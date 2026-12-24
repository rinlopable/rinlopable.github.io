/* The one secret of the calendar: the private iCal address. It lives in Windows
   Credential Manager and nowhere else. No file, no setting, no log, no backup, and no
   plain-text fallback: when the store fails, you are told and nothing is kept.

   Note that the store is per Windows user, not per program: any program you run can
   read it. */

export interface SecretStore {
  get(options: { service: string; name: string }): Promise<string | null>
  set(options: { service: string; name: string; value: string; persist?: "local" }): Promise<void>
  delete(options: { service: string; name: string }): Promise<boolean>
}

/** Windows holds 2560 bytes per credential */
const MOST = 1200

export function vault(store: SecretStore = Bun.secrets, service = "rinverse-studio.google-calendar") {
  const at = { service, name: "ical-address" }
  // the store's own message is dropped: it may repeat what it was given
  const fail = (what: string): never => {
    throw new Error(`Windows Credential Manager could not ${what} the calendar address. nothing was saved anywhere else.`)
  }
  return {
    async save(value: string) {
      if (!value || value.length > MOST) throw new Error("that is not an address studio can keep")
      // "local": without it the credential can follow a Windows account to other computers
      await store.set({ ...at, value, persist: "local" }).catch(() => fail("save"))
    },
    read: () => store.get(at).catch(() => fail("read")),
    forget: () => store.delete(at).catch(() => fail("remove")),
  }
}
