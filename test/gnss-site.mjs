// The models of the satellite time and position tests (gnss-reference.test.mjs, sim-gnss.test.mjs).

/** A receiver with a split antenna cable, two grandmasters, an NTP server, a slave; a mobile receiver and its consumers. */
export const SITE = ({ ant = 'lna: true, powered_by: rf', gmA = 'holdover: 4h, ', gmB = '', prioB = 100, ntp = 'holdover: 1h, ', secure = '', extra = '', ics = '', top = '' } = {}) => `netatlas: 1
${top}networks:
  - {id: lan, cidr: 10.0.0.0/24}
devices:
  - {id: ant, type: sensor, kind: gnss_antenna, antenna: {${ant}}, interfaces: [{id: rf, stack: opaque, signal_role: gnss_rf}, {id: dc, stack: opaque}]}
  - id: rx
    type: gnss_receiver
    services: {gnss: {constellations: [gps, galileo], bands: [L1, E1], mode: timing${secure}}}
    interfaces: [{id: rf, stack: opaque, signal_role: gnss_rf}, {id: pps1, stack: opaque, signal_role: pps}, {id: pps2, stack: opaque, signal_role: pps}, {id: dc, stack: opaque}]
  - id: gm-a
    type: server
    services:
      ptp: {clock: ordinary, profile: default_e2e_udp4, domain: 0, interfaces: [e0], role: source_capable, priority1: 100, clock_class: 6, ${gmA}reference: [{kind: pps, via: t1}]}
      ntp: {stratum: 1, ${ntp}reference: [{kind: ptp}]}
    interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: t1, stack: opaque, signal_role: pps}]
  - id: gm-b
    type: gnss_receiver
    services:
      ptp: {clock: ordinary, profile: default_e2e_udp4, domain: 0, interfaces: [e0], role: source_capable, priority1: ${prioB}, priority2: 200, clock_class: 6, ${gmB}reference: [{kind: gnss}, {kind: pps, via: t1}]}
    interfaces: [{id: e0, ip: 10.0.0.2/24}, {id: rf, stack: opaque, signal_role: gnss_rf}, {id: t1, stack: opaque, signal_role: pps}]
  - id: plc
    type: controller
    services:
      ptp: {clock: ordinary, profile: default_e2e_udp4, domain: 0, interfaces: [e0], role: receiver_only}
    interfaces: [{id: e0, ip: 10.0.0.3/24}]
  - {id: cli, type: server, services: {ntp: {upstreams: [10.0.0.1]}}, interfaces: [{id: e0, ip: 10.0.0.4/24}]}
  - id: sw
    type: switch
    interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}, {id: p4, vlans: 1}]
  - {id: psu, type: power, interfaces: [{id: o1, stack: opaque}, {id: o2, stack: opaque}]}
${extra}links:
  - {id: l1, a: "gm-a:e0", b: "sw:p1"}
  - {id: l2, a: "gm-b:e0", b: "sw:p2"}
  - {id: l3, a: "plc:e0", b: "sw:p3"}
  - {id: l4, a: "cli:e0", b: "sw:p4"}
interconnects:
  - id: rf
    class: signal
    topology: point_to_point
    technology: {name: coax}
    endpoints: [{port: "ant:rf", data: send}, {port: "rx:rf", data: receive}, {port: "gm-b:rf", data: receive}]
    parts:
      - {adapter: Amplifier 20 dB}
      - {split: 1 to 2, legs: [{end: "rx:rf"}, {end: "gm-b:rf"}]}
  - {id: pps-a, class: signal, topology: point_to_point, technology: {name: TTL}, endpoints: [{port: "rx:pps1", data: send}, {port: "gm-a:t1", data: receive}]}
  - {id: pps-b, class: signal, topology: point_to_point, technology: {name: TTL}, endpoints: [{port: "rx:pps2", data: send}, {port: "gm-b:t1", data: receive}]}
  - {id: dc-rx, class: power, topology: point_to_point, technology: {name: 24 V DC}, endpoints: [{port: "psu:o1", role: supply}, {port: "rx:dc", role: load}]}
${ics}`;

export const NAV = ({ mode = 'position', rel = 'protocol: nmea, endpoints: ["mc:e0", "nav:e0"]', serial = true } = {}) => `netatlas: 1
devices:
  - {id: ant, type: sensor, kind: gnss_antenna, interfaces: [{id: rf, stack: opaque}]}
  - id: nav
    type: gnss_receiver
    services: {gnss: {constellations: [gps], mode: ${mode}}}
    interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: rf, stack: opaque, signal_role: gnss_rf}, {id: ser, stack: opaque, signal_role: nav}]
  - {id: mc, type: server, interfaces: [{id: e0, ip: 10.0.0.2/24}, {id: ser, stack: opaque, signal_role: nav}, {id: out, stack: opaque, signal_role: nav}]}
  - {id: cam, type: endpoint, kind: camera, interfaces: [{id: ser, stack: opaque, signal_role: nav}]}
links:
  - {id: l, a: "nav:e0", b: "mc:e0"}
relations:
  - {id: pos, ${rel}}
interconnects:
  - {id: rf, class: signal, topology: point_to_point, technology: {name: coax}, endpoints: [{port: "ant:rf", data: send}, {port: "nav:rf", data: receive}]}
${serial ? '  - {id: s1, topology: point_to_point, technology: {name: RS-422}, endpoints: [{port: "nav:ser", data: send}, {port: "mc:ser", data: receive}]}\n' : ''}  - {id: s2, topology: point_to_point, technology: {name: RS-422}, endpoints: [{port: "mc:out", data: send}, {port: "cam:ser", data: receive}]}
`;

