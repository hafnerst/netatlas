/** What a Send test says while it waits for its source's address: a DHCP lease, or a PPPoE session. */

/** What gives an interface its address at runtime. */
export const leaseWord = (pppoe: boolean): string => (pppoe ? 'PPPoE session' : 'DHCP lease');

export function leaseWaitText(pppoe: boolean, dev: string, iface: string): string {
  return `a ${leaseWord(pppoe)} on ${dev}:${iface}`;
}

/** Does a test's result say that it waits for one (nothing of it is sent yet)? */
export function waitsForAddress(result: string): boolean {
  return /^waiting for a (DHCP lease|PPPoE session) on /.test(result);
}
