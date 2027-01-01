/**
 * NAT traversal of IPsec (RFC 3947, RFC 7296 §2.23, RFC 3948): one definition for the path trace, the sizes and the
 * simulation. Pure.
 *
 * IKE starts from and to UDP 500. Both IKE_SA_INIT messages say between which addresses and ports they were sent; an end
 * that gets one from or at others knows that a NAT is between the two. Then everything after IKE_SA_INIT goes from and to
 * UDP 4500: IKE, and ESP inside UDP. Without a NAT nothing changes: IKE stays on UDP 500 and ESP is IP protocol 50. It is no
 * setting of the model: both ends are taken to support it, as IKEv2 implementations do.
 */
export const IKE_PORT = 500;
export const NATT_PORT = 4500;

/** An end behind the NAT sends a keepalive when it sent nothing else for this long (RFC 3948 §4: 20 s), so that the NAT keeps its translation (ms). */
export const NATT_KEEPALIVE = 20000;

/** An IKE packet's ends, as sent or as arrived ("192.0.2.1:500"). */
export interface IkeEnds {
  src: string;
  dst: string;
}

/** Which ends of an IKE_SA_INIT a NAT changed on the way (`src`: its sender is behind one, `dst`: its receiver is); null: none. */
export function natFound(sent: IkeEnds, arrived: IkeEnds): { src: boolean; dst: boolean } | null {
  const src = sent.src !== arrived.src;
  const dst = sent.dst !== arrived.dst;
  return src || dst ? { src, dst } : null;
}

/** Is it a port IKE uses: the first one, or the one behind a NAT, which ESP shares? */
export const isIkePort = (port: number | undefined): boolean => port === IKE_PORT || port === NATT_PORT;
