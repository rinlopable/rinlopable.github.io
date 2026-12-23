---
title: True Seeing
category: crypto
solved: 2026-10-25
written: 2026-10-26
challengeAuthor: TSakuyaiba
date: 2026-12-23
uid: solve:embfmdbmcglx
---

> You found a scroll of True Seeing. For 1 hour, all illusions fade: invisible creatures appear, disguises melt away, and hidden doors open. Surely nothing about reality itself will surprise you... right?
>
> Start an instance and connect with nc.

## Penjelasan

As per usual, i unzip the file and checked server.py, pas baca, these numbers showed up first:

```text
N = 24
MLEN = 72
M = 22126059654958405975483151667495802614477930731978015355984205661525987396608555278810657319680599660864745426641119
```

Sebelum mikirin attacks and shii, i needed to know what these even mean:

- N = 24 means there are 24 secret weights
- MLEN = 72 means the server publishes 72 sums
- M is a giant number used for modulo (basically taking the remainder)
- alpha is the list of secret weights we want
- X is a hidden table of zeros and ones
- b is the list of 72 numbers we actually get to see

The part that generates everything looks like this:

```py
self.alpha = [rng.randrange(1, M) for _ in range(N)]
X = [[rng.randrange(2) for _ in range(MLEN)] for _ in range(N)]
b = [
    sum(self.alpha[j] * X[j][i] for j in range(N)) % M
    for i in range(MLEN)
]
```

Nah ternyata X itu basically on/off switches. If x\[j\]\[i\] is 1, that weight is included in the sum, if it’s 0, that weight isn’t included. For example, imagine we only have 3 secret weights:

```text
alpha = [7, 13, 29]
X column = [1, 0, 1]
```

Then the public result would be:

```text
7×1 + 13×0 + 29×1 = 36
```

Kayaknya gampang gasi kalo contohnya segini? MASALAHNYA IN THE ACTUAL CHALL WE DONT KNOW THE WEIGHTS OR EVEN THE SWITCHES!! we only know the results :/

Deepseek told me this was a Hidden Subset Sum Problem, or HSSP. At first that name sounded scary, but it just means the server adds different subsets of secret weights, and the subsets themselves are hidden too. In math notation (which i needed a minute to understand), the source is doing:

$$
b_i = \left(\sum_{j=0}^{23} \alpha_j X_{j,i}\right) \bmod M
$$

That's only saying: multiply each weight by its ON/OFF switch, add them, then take modulo M. and the goal is that we need to send the exact 24 weights back as JSON:

```json
{"alpha": [1, 2, 3]}
```

Server-nya sort our submitted list before comparing it, jadi urutannya bebas. The annoying part is that it generates a new set of secret weights and public values for every connection, allows 300 seconds, and accepts one guess per connection, So solving an old copied list of b and connecting again isn't enough. The answer belongs to that particular instance. Okay then how were we supposed to find those 24 secret numbers? My first thought was just to try possibilities. But each secret weight is basically a huge random number, so brute-forcing all 24 is completely out of the question. Aku tanya DeepSeek whether those 72 numbers could somehow help us. Dari situlah LLL mulai dibahas:

![jawaban DeepSeek soal pendekatan lattice / LLL](./assets/02.png)

I had never used LLL before, so here's the version I finally understood:

A vector is just a list of numbers, like \[1, -1, 0\]. A matrix is a table of numbers. A lattice is a set of vectors made from integer combinations of some basis vectors. LLL is an algorithm that helps find shorter, nicer vectors in a lattice. Why would we want short vectors here? Because our 72 sums are not completely unrelated; they all came from the same 24 weights.

Say our public values were:

```text
b = [7, 13, 49, 29]
```

We can notice a relationship:

```text
7 + 13 - 49 + 29 = 0
```

Or as a vector of coefficients:

```text
[1, 1, -1, 1]
```

That coefficient vector is basically telling us which sums to add and subtract to get zero. For the actual challenge, DeepSeek suggested searching for short modular relationships between the public numbers. Written mathematically:

$$
c \cdot b \equiv 0 \pmod{M}
$$

Awalnya ini keliatan kayak random symbols jir, but it means: find small-ish integer coefficients that make a combination of the public sums equal zero modulo M. Because the hidden binary matrix has 72 columns but normally only 24 independent rows, we'd expect 72 − 24 = 48 independent relationships among its columns, assuming full rank. That's where the number 48 in DeepSeek's explanations came from. It wasn't really a random target.

But then i got stuck on 1 question: where do the 0/1 patterns come from? This part is basically the entire reason I kept going back and forth with DeepSeek. Finding relationships between public sums is cool, but it doesn't directly give us the 24 secret weights. We still need those hidden switches from X. DeepSeek explained that we could put the short relationship vectors into a matrix called K. Then every genuine row x of our hidden binary matrix should satisfy:

$$
K x = 0
$$

In normal words: the hidden pattern has to obey the relationships we found.

From there, we compute a nullspace (also called a kernel):

```py
W_q = K.right_kernel_matrix()
```

A nullspace is just the set of vectors that make a matrix multiplication equal zero. This gives us a space that should contain the binary rows we're searching for. But here's what confused me: a vector can satisfy the equations without being made only of 0 and 1.

```text
[1, -1, 0, 1, ...]  ← not a valid attendance pattern
[1,  0, 0, 1, ...]  ← valid 0/1 pattern
```

DeepSeek sempet suggest LLL lagi di space itu, karena binary rows biasanya pendek. Aku mikir, wait, short doesn't automatically mean binary kan?? Then I asked for other methods. DeepSeek gave me EIGHT alternatives. ANJIR I ONLY ASKED ONE QUESTION.

![jawaban DeepSeek, metode 2: meet-in-the-middle](./assets/05.png)

One of them was meet-in-the-middle (MITM), and it sounded amazing because DeepSeek said splitting 24 into 12 + 12 would mean around 8192 operations. I asked how that would work, and later DeepSeek corrected that explanation: standard subset-sum MITM doesn't directly solve the problem of finding binary vectors inside this lattice. The coefficients needed for those vectors aren't necessarily just 0 or 1. Then I noticed one option in DeepSeek's list: ILP.

![jawaban DeepSeek, metode 4: integer linear programming](./assets/06.png)

Katanya ILP bisa nyari integer values that satisfy equations and bounds. Aku langsung mikir, LAH, isn't that exactly what we need? We already have equations, and we want answers that are literally 0 or 1. It just sounded like the thing I'd been asking about. Now, assuming we find x, how do we get alpha?

Nah, bagian ini surprisingly lebih gampang dimengerti daripada LLL. At the start we had two unknown things: the secret weights (alpha) and the hidden ON/OFF patterns (X). If the constraints let us recover the patterns, now only the weights are unknown.

Our original equation was:

$$
b = X^{T}\alpha \pmod{M}
$$

$X^T$ just means the matrix X with its rows and columns swapped. The dimensions fit:

```text
X       : 24 × 72
X^T     : 72 × 24
alpha   : 24 weights
b       : 72 public sums
```

DeepSeek's script uses modular matrix operations to calculate the candidate weights:

$$
\alpha = (XX^{T})^{-1} X b \pmod{M}
$$

This formula works when the matrix $XX^T$ is invertible modulo M. In the actual Python script, Sage handles that inverse inside Zmod(M).

```py
R = Zmod(M)
Ginv = G_mod.inverse()
alpha_vec = Ginv * X_mod * b_mod
```

Rumusnya bukan ak tiba-tiba nemuin sendiri yee, DeepSeek explained the steps. The point I took from it is simpler: once the switches are known, the secret weights become a system of linear equations. But we still have to check whether the candidate answer is right.

Funny enough, MITM showed up again, this time for something that actually fits it: checking whether the candidate weights can recreate the public sums. Split the 24 weights into two groups of 12. Each half has $2^{12} = 4096$ possible subset sums. The code checks whether pairs of those smaller sums can reproduce each published b modulo M. That's more memory-friendly than storing all $2^{24}$ possible complete subsets. Still, “every public sum is reachable” is not the same as proving the recovered weights are the exact secret weights. The server compares the actual roster. For a fake test, we can check directly because we generated the correct alpha ourselves. After several revisions and errors, I was honestly tired of getting another long code block with “should work” attached. I told DeepSeek, basically:

![chat DeepSeek: minta solvernya dites dulu pakai fake instance](./assets/09.png)

Sooner or later i got the code that i needed & the flag was successfully recovered yey, Btww ini versi offlinenya yah, so i opened nc & then i copy pasted the b trs hasilnya ak copas lg ke servernya with the format needed

## Solver

```py title="solver.py"
"""
Complete HSSP solver with z3 ILP (no brute force).
Install: pip install z3-solver numpy
Run with USE_REAL=False first. Must see "Recovered == True: True" before touching real data.
"""
import random
import numpy as np
from sage.all import matrix, ZZ, vector

# =================== CONFIG ===================
USE_REAL = True
N = 24
MLEN = 72
M = 22126059654958405975483151667495802614477930731978015355984205661525987396608555278810657319680599660864745426641119
b_real = [875609277794085088640719817505919543646381418903004013192761944504746260367820322834217384335905907158323855162011, 16451325444441997677529513545890907492846568556344993860047800299140390783963155659244117819508863446923899003702298, 15831358114041486613411156331468775931017111822289391369056457851825473813447214013314047593148608193001470681154836, 4202142832741343257707536264101055166079905545438446977409274001855314736088019392093242760605072558968827206809734, 14330447177027149664949043011142742476321556416754807267778933202408400889978216434699081510510941577436107512088083, 1879169208407228688817434183174563411108710979586969109321673481273184571423994026161474678115509108313055198011386, 2291547023729740209275719610034828095968381752557395469742511219392132482120430252873360374821120155828639347412293, 1131198183319724085370513260206279748470297449777856390757755007527501754849805818716572905202286424923686323409187, 1331606257465218471594037495020969431652555029081717747865564278679150501961541385142138643618525530855612550271270, 17537018974507729082850994422833893135597112133654554512265711072925862396125163302887451047214193012649156008049497, 18484737700190952986444273175761954867575540457587391702656739926596128806673072479441147443839441478418716781858166, 4380484791908977595938532211873675941445875385735104455352174009557259607491423680691960480389063013112471261245843, 17949952664806221718808113876547682609922467977198777128499245631387473741973828848593511346288013906218028797717910, 2425884307561771223159297976716985779681514716790596419807791534461311209522474021290812955611999663877157910492979, 1519241250015702167889020394368427836351412181781147788587162726309074601668490804273284115512942763575084709770030, 18270630965672949148099711387413309251155150263844806901773943775499902154979107405426449819097492007403516031290855, 1785821308234607488699919167454317566269911583142308626921689045440302684503542799927652417636623802172054815366759, 4136906337583996629919022920827099528148965769620876464894620286181439721715099496618107795901680815624919419343875, 10360118846125562297612922084581938891615128877980973960595296769850006722772636282929951757466641390489857006518636, 2481374990819566189655598594226494920513076833792733405771401814779209456374925151484281539322565227535125649279548, 88154053484855399309936145150756761305640592431598276136202900071371106683969551390819364565237692332803340184760, 19182510412035125209705611817736643410372597114031637240038824001169338533463916086460418627980431375403636731450210, 17694908271713036842823845571049849910903858120897388929243131527710758491138247437445187832368464956589986660508850, 2183773884953776864783987175669182974550984141510495393823343216938463945370624490989511439901698290504651061442250, 12977337739644591874465686332758860890174268835713955787290784295321913337121238912830177183851773538425562498407300, 13427113181258472582965332668802247099684822448970164434842381427377483982351762872175076851813092750750091061880941, 7495085309254577769647497989497841889123892853384567006415798738882277956563522330929504462666973771385722462238041, 6856866692952898280618006070742951990522433625110432154780328966880718536618602563052990597912486417000606735075360, 1154927821218491276871001913621261290011861387515670258198837439473400270537656635626087430275373738101803601178440, 5758684576558007133914721195936783425434406496736740529389993773135136723245440299458532731446616271642230737559627, 12312610116942572601547816196682252307034585404595404049161986852886221199911316093827832798640048830971750401663848, 21718569134580652863371440333299012449040793839842235796399343330827397205014772713729921375914495124371883614163398, 20438744085428375841004930956996284829370308629621432648808755191740156327742341914857228318709756994920715687250922, 20609658539592728727734426213890303597973742378520430103473226327597695330064606999317141123062293787209598496057563, 2925679853795761869533250899528452440973226738829009835073180098213022472980599867444732055262146192348768405247845, 13133550001178829486570103644953979714963452563642174118547009226640681972930797181733106539793359271668472408740777, 2874179026003785334282939281351737035404196095321929028081972822134924375828405278167164690523360415241632592655442, 21810451540700517757353169809014168189118809418709922762023245224030477307338212517658483864410017513939706638260548, 3424669870305508482848028792318778630190642324708718032822414757687461161991995719479035858836291946504180193021719, 6330403703474577016119492611735503055736429153457687161912483155744426702136816583560514026557886479349677636662445, 11558466020549396474919231957579525112662764277824561549348440111457810766510715218625422246615608466839129376750833, 7223815092707987849123345094066498382169933214768663605032490606387844544513534830419708121196632234378623695509909, 17815763241004962123955890206191628021844355608580705987827991493988821543118736279074138173277307601739194543807133, 11551731513406779990498184057397263390083891427061551275669356804028514612111263251493509017940646453888721805408118, 20628099176061435747048840506934796478526536816432383995202775147472123818399422874905061552416169292801279682160181, 3679482266365247953130344331868426537796176288987796033700527390007108266920632124442041063784412385810112758380645, 9182469217166619266821956593096241971197319006158766268530129343430885296861958050042601998417606478715378035404050, 19399167558766923033847616008510237641612407022688552272114036094341667266698537211472694170608591648518109866806983, 1402174397011720499134612545358323782604863516450284020367166856150604236947419146834954830827294830737516496394054, 21728696284861942503734396972422766578941256480066912245695145951937724566407826962659573435291524001308373427197728, 1515040212081329361723572147180561244888900974820322414285254857974842200632860908599286371919293585522805260075103, 11655091379673447643310252165504122332344927204797087069221333910651714558994205484128188185842499211669901396179281, 5395574496428549955402019346295753744849282935458390089137271201475793739538602030863485737723103365761854105081615, 17146336371037000233920379864077713847464546245593690763033044607342512794155158078880386689310980627105157641230679, 22106383349521805421476046546656037316501502107683439008830573689054179060819435991974872420575018868306376302528152, 923104506372254167297319062618232686618511003132414872072202071717805420313288839911924834014157449837084190407208, 10885519490423070607365682983501954041748595163402545637668230354218221652679700532772604634166347459461666220770833, 18307590913164214911913936208928438291269521927344091980969621550406547305190979930837276833061983249055553109056878, 4805575666575532625262521629393368080872573164243665742176533050167004992127141979221346766173078758096417018285061, 10577201583103306882300434757524256348738174683777621451276309130327897943411899558902719931070095521444041345302282, 5189248116052583206512081290043173811274633693027880501526550947986417160341112614979395280289300421403843751207439, 9666971628449814821397570879540292594790818658131694667105804058379445832033364176441892453008063542722113934084518, 4100013165987484204882023533986070955772033952893823193308553041577982706250131807466069671493631024238020677244982, 11901533858784052436198552757740388271916191385444688701827209837372471922538171092381306466602577392767161221041873, 18612349092551926601097425008415490470777565512944134211805060240343676455728019615681173171699115585109182200195436, 3620874002191119906232660824992276262952772281768136398536035815084883605407915543839016934439673796967233596792165, 1408781926792750202448591445357231729649616306017623756627226130959965723375455239320789653425877276948139554560736, 12458675106230898722264155158702114723991234403762121275207305336875509926157179393812411098612218526528521801394028, 9177807283861768968202054077869171952716705608056629136917892891995706077167430518494791959920481187132521969112652, 10394555493011539830335542002546463994092575299022646902378414980009579633351498039856906054604541918002326872125788, 20084032436672564946496286098635003659312169169077540012027924499951814189199307380500166326983831174598281703184656, 19359317140189515051775375440301298941132161238771377864201762366277290896993732855087115671120877819538084220890992]   # paste real b when USE_REAL=True
# ==============================================

def log(msg):
    print(msg, flush=True)

if USE_REAL:
    log("=" * 60); log("MODE: REAL"); log("=" * 60)
    b = [int(x) % M for x in b_real]
    assert len(b) == MLEN, f"len(b)={len(b)} != {MLEN}"
    alpha_true = None
else:
    log("=" * 60); log("MODE: FAKE"); log("=" * 60)
    rng = random.SystemRandom()
    alpha_true = [rng.randrange(1, M) for _ in range(N)]
    X_true = [[rng.randrange(2) for _ in range(MLEN)] for _ in range(N)]
    b = [sum(alpha_true[j] * X_true[j][i] for j in range(N)) % M for i in range(MLEN)]
    log(f"alpha_true (sorted) first 3: {sorted(alpha_true)[:3]}...")

log(f"N={N}, MLEN={MLEN}, M.bit_length={M.bit_length()}, len(b)={len(b)}")


# =================== STEP 1: LLL kernel ===================
def step1(b, M, N):
    m = len(b)
    log(f"\n[STEP 1] LLL kernel lattice (m={m})...")
    j = next(i for i in range(m) if b[i] % M != 0)
    inv_bj = pow(int(b[j]), M - 2, M)
    rows = []
    for i in range(m):
        row = [0] * m
        if i == j:
            row[j] = M
        else:
            row[j] = (-inv_bj * int(b[i])) % M
            row[i] = 1
        rows.append(row)
    L = matrix(ZZ, rows)
    det_bits = int(L.det()).bit_length()
    log(f"  lattice {L.nrows()}x{L.ncols()}, det bits={det_bits}")
    assert det_bits == M.bit_length(), f"det bits {det_bits} != {M.bit_length()}"
    Lred = L.LLL()
    norms = sorted(float(r.norm()) for r in Lred.rows() if r.norm() > 0)
    log(f"  shortest 5: {[round(x, 2) for x in norms[:5]]}")
    n_short = sum(1 for x in norms if x < 20)
    log(f"  vectors norm<20: {n_short} (expect ~{m-N})")
    assert n_short >= m - N, f"only {n_short} short"
    ker_vecs = []
    for r in sorted(Lred.rows(), key=lambda x: float(x.norm())):
        if r.norm() == 0:
            continue
        trial = matrix(ZZ, ker_vecs + [r])
        if trial.rank() > len(ker_vecs):
            ker_vecs.append(r)
        if len(ker_vecs) == m - N:
            break
    K = matrix(ZZ, ker_vecs)
    log(f"  K dims={K.dimensions()} rank={K.rank()}")
    return K


# =================== STEP 2: W = ker(K) ===================
def step2(K, N, m):
    log(f"\n[STEP 2] W = ker(K), expect {N}x{m}...")
    W_q = K.right_kernel_matrix()
    log(f"  right_kernel dims={W_q.dimensions()}, base={W_q.base_ring()}")
    if W_q.base_ring() == ZZ:
        W = matrix(ZZ, W_q)
    else:
        d = W_q.denominator()
        W = matrix(ZZ, W_q * d)
    log(f"  W dims={W.dimensions()}")
    assert W.nrows() == N and W.ncols() == m, f"W shape {W.dimensions()}"
    W = W.LLL()
    W_np = np.array([[int(W[i, j]) for j in range(m)] for i in range(N)], dtype=np.int64)
    row_norms = np.linalg.norm(W_np.astype(float), axis=1)
    log(f"  LLL(W) row norms: {[round(float(x), 2) for x in row_norms]}")
    log(f"  W max |entry|: {int(np.abs(W_np).max())}")
    binary_rows = []
    for i in range(N):
        v = W_np[i]
        if int(v.min()) >= 0 and int(v.max()) <= 1 and int(v.sum()) > 0:
            binary_rows.append(v.tolist())
    log(f"  binary rows from LLL(W): {len(binary_rows)}/{N}")
    return W_np, binary_rows


# =================== STEP 3: z3 ILP (no brute force) ===================
def step3(W_np, binary_rows, N, m):
    from z3 import Solver, Int, Sum, Or, sat
    log(f"\n[STEP 3] z3 ILP: cari {N} vektor binary di W...")

    found = list(binary_rows)
    seen = set(tuple(int(x) for x in v) for v in found)
    if len(found) >= N:
        log("  sudah cukup dari LLL(W)")
        return found[:N]

    y_bound = 50
    timeout_ms = 120000
    sols_y = []

    for it in range(500):
        s = Solver()
        s.set("timeout", timeout_ms)

        y = [Int(f"y_{it}_{i}") for i in range(N)]
        for i in range(N):
            s.add(y[i] >= -y_bound, y[i] <= y_bound)

        # CONSTRAINT INTI: 0 ≤ Σ_i W[i,k]·y_i ≤ 1 untuk setiap kolom k
        for k in range(m):
            expr = Sum([int(W_np[i][k]) * y[i] for i in range(N)])
            s.add(expr >= 0, expr <= 1)

        # Exclude semua solusi y sebelumnya
        for prev in sols_y:
            s.add(Or([y[i] != prev[i] for i in range(N)]))

        # Exclude y = 0
        s.add(Or([y[i] != 0 for i in range(N)]))

        r = s.check()
        if r != sat:
            log(f"  iter {it}: solver={r}")
            break

        model = s.model()
        y_sol = [model.evaluate(y[i]).as_long() for i in range(N)]
        w_sol = [sum(int(W_np[i][k]) * y_sol[i] for i in range(N)) for k in range(m)]

        if not all(0 <= v <= 1 for v in w_sol):
            log(f"  iter {it}: NOT BINARY (bug)")
            continue

        sols_y.append(y_sol)
        key = tuple(int(x) for x in w_sol)
        if key in seen or sum(w_sol) == 0:
            continue
        seen.add(key)
        found.append(w_sol)
        log(f"  iter {it}: binary #{len(found)}, weight={sum(w_sol)}, |y|inf={max(abs(v) for v in y_sol)}")

        if len(found) >= N:
            rank = np.linalg.matrix_rank(np.array(found, dtype=float))
            if rank >= N:
                log(f"  ✓ rank {rank}/{N}, cukup")
                return found[:N]

    log(f"  total binary: {len(found)}/{N}")
    return found[:N] if len(found) >= N else found


# =================== STEP 4: alpha ===================
def step4(binary_vecs, b, M, N):
    from sage.all import Zmod
    log(f"\n[STEP 4] Solve alpha = (X Xᵀ)⁻¹ X b mod M...")
    X_rows = []
    for v in binary_vecs:
        if len(X_rows) < N:
            trial = matrix(ZZ, X_rows + [v])
            if trial.rank() > len(X_rows):
                X_rows.append(v)
    log(f"  independent vectors: {len(X_rows)}/{N}")
    if len(X_rows) < N:
        return None

    X = matrix(ZZ, X_rows)
    G = (X * X.transpose()) % M
    R = Zmod(M)
    G_mod = matrix(R, [[int(G[i, j]) for j in range(N)] for i in range(N)])

    try:
        Ginv = G_mod.inverse()
    except Exception as e:
        log(f"  ✗ G tidak invertible mod M: {e}")
        return None

    b_mod = vector(R, [int(x) % M for x in b])
    X_mod = matrix(R, [[int(X[i, j]) for j in range(len(b))] for i in range(N)])
    alpha_vec = Ginv * X_mod * b_mod
    alpha_list = sorted([int(a) for a in alpha_vec])
    log("  ✓ alpha computed")
    return alpha_list


# =================== VERIFY (MITM, no 2^N memory) ===================
def verify(alpha, b, M):
    N = len(alpha)
    half = N // 2
    log(f"\n[VERIFY] MITM, 2^{half}+2^{N-half}...")
    s1 = [0]
    for a in alpha[:half]:
        s1 = s1 + [(x + a) % M for x in s1]
    s2 = [0]
    for a in alpha[half:]:
        s2 = s2 + [(x + a) % M for x in s2]
    set2 = set(s2)
    log(f"  |s1|={len(s1)}, |s2|={len(s2)}")
    b_set = set(int(x) % M for x in b)
    missing = [b_i for b_i in b_set if not any((b_i - s1_i) % M in set2 for s1_i in s1)]
    if missing:
        return False, f"{len(missing)}/{len(b_set)} unreachable"
    return True, f"all {len(b_set)} distinct b_i reachable"


# =================== RUN ===================
result = None
try:
    K = step1(b, M, N)
    W_np, binary_rows = step2(K, N, len(b))
    found = step3(W_np, binary_rows, N, len(b))
    if len(found) < N:
        log(f"\n✗ only {len(found)} binary vectors, need {N}")
    else:
        alpha = step4(found, b, M, N)
        if alpha is not None:
            ok, msg = verify(alpha, b, M)
            log(f"\n[VERIFY] {msg}")
            if ok:
                log("=" * 60)
                log("✓✓✓ SOLVED")
                log("=" * 60)
                log(f"alpha = {alpha}")
                result = alpha
            else:
                log("✗ verify failed")
except Exception:
    import traceback
    traceback.print_exc()

if not USE_REAL and result is not None:
    log("\n" + "=" * 60)
    log("COMPARE WITH GROUND TRUTH")
    log("=" * 60)
    true_sorted = sorted(alpha_true)
    match = (result == true_sorted)
    log(f"Recovered == True: {match}")
    if not match:
        diffs = [(i, r, t) for i, (r, t) in enumerate(zip(result, true_sorted)) if r != t]
        log(f"First diffs: {diffs[:5]}")
```

Flag : SCH26{i_cast_true_seeing_finally_i_can_see_the_truth_of_the_world_w_w_w_wWwwwwhattt_it_cant_be_THE_SEA_IS_SOUP_90badaf76a}
