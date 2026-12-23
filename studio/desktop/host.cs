/*
  rinverse Studio's window owner. Compiled on your computer by install.ts with
  the C# compiler that ships with Windows, so it is C# 5 and nothing else.

  It starts studio (bun, hidden), opens it in an Edge app window with a profile
  of its own, watches that window, and ends studio when the window is closed.
  It touches only the windows of its own Edge profile and the bun it started.
*/
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Program
{
    public const string Name = "rinverse Studio";
    public const string AppId = "rinverse.studio";

    [STAThread]
    static int Main(string[] args)
    {
        string home = Path.GetDirectoryName(Application.ExecutablePath);
        string id = Hash(home.ToLowerInvariant());
        Win.SetProcessDPIAware();
        Application.EnableVisualStyles();
        string verb = args.Length > 0 ? args[0] : "";

        if (verb == "--shortcuts" || verb == "--unshortcut")
        {
            var folders = new List<string>();
            for (int i = 1; i < args.Length; i++) folders.Add(args[i]);
            if (folders.Count == 0)
            {
                folders.Add(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
                folders.Add(Environment.GetFolderPath(Environment.SpecialFolder.Programs));
            }
            foreach (string folder in folders)
            {
                string link = Path.Combine(folder, Name + ".lnk");
                if (verb == "--unshortcut")
                {
                    // only a shortcut that points here is ours to remove
                    if (File.Exists(link) && Shortcut.Target(link).Equals(Application.ExecutablePath, StringComparison.OrdinalIgnoreCase)) File.Delete(link);
                }
                else Shortcut.Create(link, Application.ExecutablePath, Path.Combine(home, "cat.ico"), home);
                Console.WriteLine(link);
            }
            return 0;
        }

        bool first;
        using (var mutex = new Mutex(true, "Local\\rinverse-studio-" + id, out first))
        {
            var show = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\rinverse-studio-show-" + id);
            var quit = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\rinverse-studio-quit-" + id);
            if (verb == "--running") return first ? 0 : 1;
            if (verb == "--quit") { if (!first) quit.Set(); return 0; }
            if (!first)
            {
                Win.AllowSetForegroundWindow(-1);
                show.Set();
                return 0;
            }
            Application.Run(new Host(home, show, quit));
            GC.KeepAlive(mutex);
        }
        return 0;
    }

    static string Hash(string text)
    {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(text)), 0, 8).Replace("-", "");
    }
}

sealed class Host : ApplicationContext
{
    enum State { Opening, Open, Closing, Dead }

    readonly string home, profile, runDir, logFile, placementFile;
    readonly EventWaitHandle show, quit;
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    readonly ConcurrentQueue<string> heard = new ConcurrentQueue<string>();
    readonly Stopwatch since = new Stopwatch();
    readonly StringBuilder errors = new StringBuilder();
    Process bun;
    IntPtr job;
    Splash splash;
    State state = State.Opening;
    string edge, failure, placement;
    bool ready, wantWindow = true, seen, signedIn, exited;
    int busy, gone, launches, ticks;
    long launchedAt;
    List<IntPtr> stale;

    public Host(string home, EventWaitHandle show, EventWaitHandle quit)
    {
        this.home = home;
        this.show = show;
        this.quit = quit;
        profile = Path.Combine(home, "profile");
        runDir = Path.Combine(home, "run");
        logFile = Path.Combine(home, "studio.log");
        placementFile = Path.Combine(home, "window.txt");
        try { File.WriteAllText(logFile, ""); } catch (IOException) { }
        since.Start();
        SystemEvents.SessionEnding += OnSessionEnding;
        timer.Interval = 120;
        timer.Tick += delegate { Tick(); };

        string problem = Prepare();
        if (problem != null) { Say(problem); Environment.Exit(1); }
        timer.Start();
    }

    /// everything that has to be true before anything starts. null when it is
    string Prepare()
    {
        var config = new Dictionary<string, string>();
        string file = Path.Combine(home, "config.txt");
        if (File.Exists(file))
            foreach (string line in File.ReadAllLines(file))
            {
                int at = line.IndexOf('=');
                if (at > 0) config[line.Substring(0, at)] = line.Substring(at + 1);
            }
        string project, exe;
        if (!config.TryGetValue("project", out project) || !File.Exists(Path.Combine(project, "studio", "desktop", "launcher.ts")))
            return "the rinverse project folder is not where it was. run studio\\desktop\\install.cmd again from its new place.";
        config.TryGetValue("bun", out exe);
        if (exe == null || !File.Exists(exe)) exe = OnPath("bun.exe");
        if (exe == null) return "bun is not installed, or not where it was. install bun, then run studio\\desktop\\install.cmd again.";
        if (!Directory.Exists(Path.Combine(project, "node_modules")))
            return "the project's packages are missing. open a terminal in the project folder and run: bun install";
        edge = FindEdge();
        if (edge == null) return "microsoft edge was not found.";

        // a window left over from a run that crashed: ask it to close, as the X would
        stale = Win.Of(profile);
        foreach (IntPtr window in stale) { Win.Focus(window); Win.Close(window); }

        var start = new ProcessStartInfo(exe, Quote(Path.Combine(project, "studio", "desktop", "launcher.ts")) + " " + Quote(runDir) + " " + Quote(Path.Combine(home, "cat.png")));
        start.WorkingDirectory = project;
        start.UseShellExecute = false;
        start.CreateNoWindow = true;
        start.RedirectStandardInput = start.RedirectStandardOutput = start.RedirectStandardError = true;
        start.StandardOutputEncoding = start.StandardErrorEncoding = Encoding.UTF8;
        try
        {
            bun = Process.Start(start);
        }
        catch (Exception e) { return "bun could not start: " + e.Message; }
        // holds what bun starts, so a crash leaves no build running on its own
        job = Win.CreateJobObject(IntPtr.Zero, null);
        Win.AssignProcessToJobObject(job, bun.Handle);
        bun.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) heard.Enqueue(e.Data); };
        bun.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
        {
            if (e.Data == null) return;
            lock (errors) if (errors.Length < 4000) errors.AppendLine(e.Data);
        };
        bun.BeginOutputReadLine();
        bun.BeginErrorReadLine();
        Log("studio starting, process " + bun.Id);
        return null;
    }

    void Tick()
    {
        ticks++;
        string line;
        while (heard.TryDequeue(out line)) Hear(line);

        List<IntPtr> windows = Win.Of(profile);
        if (stale.Count > 0)
        {
            stale = stale.FindAll(windows.Contains);
            if (stale.Count > 0) return; // it may be asking about unsaved changes
            windows = Win.Of(profile);
        }

        if (quit.WaitOne(0))
        {
            Log("asked to quit");
            if (windows.Count == 0) Stop();
            foreach (IntPtr window in windows) { Win.Focus(window); Win.Close(window); }
        }

        if (show.WaitOne(0))
        {
            Log("opened again");
            if (windows.Count > 0 && state != State.Closing) Win.Focus(windows[0]);
            else if (state == State.Closing && !exited) { state = State.Opening; wantWindow = true; seen = signedIn = false; launches = 0; since.Restart(); Tell("open"); }
        }

        if (!exited && bun.HasExited) Exited();

        if (state == State.Opening && !seen && since.ElapsedMilliseconds > 500 && splash == null && failure == null)
        {
            splash = new Splash(Path.Combine(home, "cat.png"), Path.Combine(home, "cat.ico"));
            splash.Show();
            splash.Update(); // paint now: the next few ticks may be busy
        }

        if (state == State.Opening && ready && wantWindow) { wantWindow = false; Tell("open"); }

        if (windows.Count > 0)
        {
            gone = 0;
            if (!seen && state != State.Dead)
            {
                seen = true;
                state = State.Open;
                Win.Identify(windows[0], Application.ExecutablePath, Path.Combine(home, "cat.ico"));
                Restore(windows[0]);
                Win.Focus(windows[0]);
                Log("window open");
            }
            // the splash stays until the page is in, so nothing blank shows
            if (splash != null && seen && (signedIn || since.ElapsedMilliseconds > 15000)) HideSplash();
            else if (splash != null && seen) splash.Activate();
            // one window: with a box open over it there is nothing new to remember
            if (seen && signedIn && ticks % 8 == 0 && windows.Count == 1) Remember(windows[0]);
        }
        else if (seen && state == State.Open)
        {
            if (++gone >= 5) { Log("window closed"); Stop(); }
        }
        else if (state == State.Opening && !seen && launches > 0 && since.ElapsedMilliseconds - launchedAt > 8000)
        {
            // an edge that was still shutting down can swallow the first try
            if (launches < 2) Launch();
            else if (since.ElapsedMilliseconds - launchedAt > 30000) { launches = 0; Say("edge did not open a window. details are in " + logFile); Stop(); }
        }

        if (state == State.Dead && windows.Count == 0) Finish();
        if (state == State.Closing && exited) Finish();
    }

    void Hear(string line)
    {
        if (!line.StartsWith("@")) return;
        Log(line);
        if (line.StartsWith("@ready")) ready = true;
        else if (line == "@open") Launch();
        else if (line == "@signed-in") signedIn = true;
        else if (line.StartsWith("@busy ")) int.TryParse(line.Substring(6), out busy);
        else if (line.StartsWith("@error studio-running"))
            failure = "studio is already running: in a terminal (bun run studio), or still finishing a publish from before. close it or wait a moment, then open rinverse Studio again.";
        else if (line.StartsWith("@error")) failure = "studio could not start.\n\n" + line.Substring(6).Trim();
    }

    void Launch()
    {
        launches++;
        launchedAt = since.ElapsedMilliseconds;
        string page = new Uri(Path.Combine(runDir, "start.html")).AbsoluteUri;
        var start = new ProcessStartInfo(edge,
            "--app=" + page + " --user-data-dir=" + Quote(profile) +
            " --no-first-run --no-default-browser-check --disable-background-mode --disable-sync");
        // shell execute: edge inherits none of this program's pipes to bun
        start.UseShellExecute = true;
        try { using (Process.Start(start)) { } }
        catch (Exception e) { Say("edge could not start: " + e.Message); Stop(); }
    }

    void Stop()
    {
        state = State.Closing;
        HideSplash();
        Tell("stop");
    }

    void Tell(string command)
    {
        if (exited) return;
        try { bun.StandardInput.WriteLine(command); bun.StandardInput.Flush(); }
        catch (IOException) { }
    }

    void Exited()
    {
        bun.WaitForExit(); // the rest of its output
        string line;
        while (heard.TryDequeue(out line)) Hear(line);
        exited = true;
        Log("studio ended with " + bun.ExitCode);
        if (state == State.Closing && bun.ExitCode == 0) return;

        Win.TerminateJobObject(job, 1); // only what this bun started
        lock (errors) Log(errors.ToString());
        try { File.Delete(Path.Combine(runDir, "start.html")); } catch (IOException) { }
        HideSplash();
        state = State.Dead;
        if (failure == null)
            failure = seen
                ? "studio's server stopped unexpectedly. anything not saved is still on screen: copy it, close the window, then open rinverse Studio again."
                : "studio could not start. details are in " + logFile;
        Say(failure);
    }

    void Finish()
    {
        timer.Stop();
        HideSplash();
        SystemEvents.SessionEnding -= OnSessionEnding;
        Log("done");
        ExitThread();
    }

    void OnSessionEnding(object sender, SessionEndingEventArgs e)
    {
        // windows is shutting down in the middle of a write: ask it to wait
        if (busy > 0) e.Cancel = true;
    }

    void HideSplash()
    {
        if (splash == null) return;
        splash.Close();
        splash.Dispose();
        splash = null;
    }

    void Restore(IntPtr window)
    {
        if (!File.Exists(placementFile))
        {
            // the first time: a roomy window in the middle, not edge's narrow default
            var room = Screen.PrimaryScreen.WorkingArea;
            int wide = Math.Min(room.Width * 9 / 10, 1600), tall = room.Height * 9 / 10;
            Win.Place(window, new Rectangle(room.X + (room.Width - wide) / 2, room.Y + (room.Height - tall) / 2, wide, tall), false);
            return;
        }
        string[] part = File.ReadAllText(placementFile).Trim().Split(' ');
        int x, y, w, h;
        if (part.Length != 5 || !int.TryParse(part[0], out x) || !int.TryParse(part[1], out y) || !int.TryParse(part[2], out w) || !int.TryParse(part[3], out h)) return;
        var wanted = new Rectangle(x, y, Math.Max(w, 500), Math.Max(h, 400));
        // a screen that is not plugged in any more: centre on the main one instead
        bool visible = false;
        foreach (Screen screen in Screen.AllScreens)
        {
            var shown = Rectangle.Intersect(screen.WorkingArea, new Rectangle(wanted.X, wanted.Y, wanted.Width, 40));
            if (shown.Width >= 120 && shown.Height >= 20) visible = true;
        }
        if (!visible)
        {
            var area = Screen.PrimaryScreen.WorkingArea;
            wanted.Width = Math.Min(wanted.Width, area.Width);
            wanted.Height = Math.Min(wanted.Height, area.Height);
            wanted.X = area.X + (area.Width - wanted.Width) / 2;
            wanted.Y = area.Y + (area.Height - wanted.Height) / 2;
        }
        Win.Place(window, wanted, part[4] == "1");
    }

    void Remember(IntPtr window)
    {
        Rectangle at;
        bool maximised, minimised;
        if (!Win.Placement(window, out at, out maximised, out minimised) || minimised) return;
        string now = string.Format("{0} {1} {2} {3} {4}", at.X, at.Y, at.Width, at.Height, maximised ? 1 : 0);
        if (now == placement) return;
        placement = now;
        try { File.WriteAllText(placementFile, now); } catch (IOException) { }
    }

    void Log(string text)
    {
        // the login link never comes this way. taken out all the same
        text = Regex.Replace(text, "code=[\\w-]+", "code=...");
        try { File.AppendAllText(logFile, DateTime.Now.ToString("HH:mm:ss.fff ") + text + Environment.NewLine); }
        catch (IOException) { }
    }

    void Say(string text)
    {
        Log("message: " + text);
        if (Environment.GetEnvironmentVariable("RINVERSE_STUDIO_QUIET") != null) return;
        bool ticking = timer.Enabled;
        timer.Stop();
        MessageBox.Show(text, Program.Name, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        if (ticking) timer.Start();
    }

    static string Quote(string path) { return "\"" + path.TrimEnd('\\') + "\""; }

    static string OnPath(string name)
    {
        foreach (string folder in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            try
            {
                string full = Path.Combine(folder.Trim(), name);
                if (folder.Trim() != "" && File.Exists(full)) return full;
            }
            catch (ArgumentException) { }
        }
        return null;
    }

    static string FindEdge()
    {
        const string key = @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe";
        foreach (RegistryKey root in new[] { Registry.CurrentUser, Registry.LocalMachine })
            using (RegistryKey found = root.OpenSubKey(key))
            {
                var path = found == null ? null : found.GetValue(null) as string;
                if (path != null && File.Exists(path)) return path;
            }
        foreach (string folder in new[] { Environment.GetEnvironmentVariable("ProgramFiles(x86)"), Environment.GetEnvironmentVariable("ProgramFiles") })
        {
            if (folder == null) continue;
            string path = Path.Combine(folder, @"Microsoft\Edge\Application\msedge.exe");
            if (File.Exists(path)) return path;
        }
        return null;
    }
}

/// the cat and two words, only when opening takes a moment
sealed class Splash : Form
{
    readonly Image cat;

    public Splash(string picture, string icon)
    {
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        ShowInTaskbar = false;
        Text = Program.Name;
        BackColor = Color.FromArgb(17, 17, 17);
        float scale;
        using (Graphics g = CreateGraphics()) scale = g.DpiX / 96f;
        ClientSize = new Size((int)(260 * scale), (int)(210 * scale));
        DoubleBuffered = true;
        if (File.Exists(picture)) cat = Image.FromStream(new MemoryStream(File.ReadAllBytes(picture)));
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        float scale = g.DpiX / 96f;
        using (var edge = new Pen(Color.FromArgb(42, 42, 46))) g.DrawRectangle(edge, 0, 0, Width - 1, Height - 1);
        if (cat != null)
        {
            g.InterpolationMode = InterpolationMode.NearestNeighbor;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            int side = (int)(128 * scale);
            g.DrawImage(cat, (Width - side) / 2, (int)(22 * scale), side, side);
        }
        using (var font = new Font("Consolas", 11f))
        using (var ink = new SolidBrush(Color.FromArgb(196, 168, 236)))
        using (var centred = new StringFormat { Alignment = StringAlignment.Center })
            g.DrawString("opening studio...", font, ink, new RectangleF(0, 166 * scale, Width, 30 * scale), centred);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && cat != null) cat.Dispose();
        base.Dispose(disposing);
    }
}

static class Win
{
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    delegate bool Each(IntPtr window, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int how);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr window, ref WINDOWPLACEMENT placement);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out RECT rect);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint which);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32.dll")] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] public static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr window, ref Guid iid, out IPropertyStore store);

    [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)]
    struct WINDOWPLACEMENT { public int length, flags, showCmd; public POINT min, max; public RECT normal; }

    /// the windows of the edge that uses this profile folder, and of no other
    public static List<IntPtr> Of(string profile)
    {
        var found = new List<IntPtr>();
        // chromium keeps one message-only window per profile, titled with its folder
        IntPtr marker = FindWindowEx(new IntPtr(-3), IntPtr.Zero, "Chrome_MessageWindow", profile);
        if (marker == IntPtr.Zero) return found;
        uint owner;
        GetWindowThreadProcessId(marker, out owner);
        EnumWindows(delegate(IntPtr window, IntPtr l)
        {
            uint process;
            GetWindowThreadProcessId(window, out process);
            var cls = new StringBuilder(64);
            GetClassName(window, cls, 64);
            RECT r;
            // a minimised window is still a window. tooltips and menus are too small to count
            if (process == owner && IsWindowVisible(window) && cls.ToString() == "Chrome_WidgetWin_1" &&
                (IsIconic(window) || (GetWindowRect(window, out r) && r.Right - r.Left > 300 && r.Bottom - r.Top > 200)))
                found.Add(window);
            return true;
        }, IntPtr.Zero);
        // the app window first: a "leave site?" box is a window too, and never the one to remember
        found.Sort(delegate(IntPtr a, IntPtr b) { return Weight(b).CompareTo(Weight(a)); });
        return found;
    }

    static long Weight(IntPtr window)
    {
        RECT r;
        if (GetWindow(window, 4) != IntPtr.Zero || !GetWindowRect(window, out r)) return 0; // 4: its owner
        return IsIconic(window) ? 1 : (long)(r.Right - r.Left) * (r.Bottom - r.Top);
    }

    public static void Focus(IntPtr window)
    {
        if (IsIconic(window)) ShowWindow(window, 9);
        SetForegroundWindow(window);
    }

    /// what the X does: the page may still ask about unsaved changes
    public static void Close(IntPtr window) { PostMessage(window, 0x0010, IntPtr.Zero, IntPtr.Zero); }

    public static void Place(IntPtr window, Rectangle at, bool maximised)
    {
        ShowWindow(window, 9);
        // twice: moving to a screen with another scale resizes the window on the way
        SetWindowPos(window, IntPtr.Zero, at.X, at.Y, at.Width, at.Height, 0x0004);
        SetWindowPos(window, IntPtr.Zero, at.X, at.Y, at.Width, at.Height, 0x0004);
        if (maximised) ShowWindow(window, 3);
    }

    /// where the window goes when it is not maximised, in screen pixels
    public static bool Placement(IntPtr window, out Rectangle at, out bool maximised, out bool minimised)
    {
        var p = new WINDOWPLACEMENT();
        p.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));
        at = Rectangle.Empty;
        maximised = IsZoomed(window);
        minimised = IsIconic(window);
        RECT r;
        if (maximised)
        {
            if (!GetWindowPlacement(window, ref p)) return false;
            r = p.normal;
        }
        else if (!GetWindowRect(window, out r)) return false;
        at = Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
        return true;
    }

    /// makes the taskbar treat the edge window as rinverse Studio, with its icon
    public static void Identify(IntPtr window, string exe, string icon)
    {
        var iid = typeof(IPropertyStore).GUID;
        IPropertyStore store;
        if (SHGetPropertyStoreForWindow(window, ref iid, out store) != 0) return;
        Properties.Set(store, 2, "\"" + exe + "\"");
        Properties.Set(store, 4, Program.Name);
        Properties.Set(store, 3, icon + ",0");
        Properties.Set(store, 5, Program.AppId);
        store.Commit();
        Marshal.ReleaseComObject(store);
    }
}

[StructLayout(LayoutKind.Sequential, Pack = 4)] struct PROPERTYKEY { public Guid fmtid; public int pid; }
[StructLayout(LayoutKind.Sequential)] struct PROPVARIANT { public ushort vt, r1, r2, r3; public IntPtr pointer, more; }

[ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPropertyStore
{
    void GetCount(out uint count);
    void GetAt(uint index, out PROPERTYKEY key);
    void GetValue(ref PROPERTYKEY key, out PROPVARIANT value);
    void SetValue(ref PROPERTYKEY key, ref PROPVARIANT value);
    void Commit();
}

static class Properties
{
    /// the System.AppUserModel.* family: 2 relaunch command, 3 icon, 4 name, 5 id
    public static void Set(IPropertyStore store, int pid, string text)
    {
        var key = new PROPERTYKEY { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = pid };
        var value = new PROPVARIANT { vt = 31, pointer = Marshal.StringToCoTaskMemUni(text) };
        store.SetValue(ref key, ref value);
        Marshal.FreeCoTaskMem(value.pointer);
    }
}

[ComImport, Guid("00021401-0000-0000-C000-000000000046")] class ShellLink { }

[ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellLink
{
    void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int size, IntPtr data, uint flags);
    void GetIDList(out IntPtr list);
    void SetIDList(IntPtr list);
    void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder text, int size);
    void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string text);
    void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int size);
    void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string path);
    void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder text, int size);
    void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string text);
    void GetHotkey(out short key);
    void SetHotkey(short key);
    void GetShowCmd(out int how);
    void SetShowCmd(int how);
    void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int size, out int index);
    void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path, int index);
    void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
    void Resolve(IntPtr window, uint flags);
    void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
}

static class Shortcut
{
    public static void Create(string file, string target, string icon, string folder)
    {
        var link = (IShellLink)new ShellLink();
        link.SetPath(target);
        link.SetWorkingDirectory(folder);
        link.SetIconLocation(icon, 0);
        link.SetDescription("your portfolio's own little workshop");
        var store = (IPropertyStore)link;
        Properties.Set(store, 5, Program.AppId);
        store.Commit();
        ((System.Runtime.InteropServices.ComTypes.IPersistFile)link).Save(file, true);
    }

    public static string Target(string file)
    {
        var link = (IShellLink)new ShellLink();
        ((System.Runtime.InteropServices.ComTypes.IPersistFile)link).Load(file, 0);
        var path = new StringBuilder(520);
        link.GetPath(path, path.Capacity, IntPtr.Zero, 4);
        return path.ToString();
    }
}
