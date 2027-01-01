/**
 * Help → User Manual and Help → License: their content, built from text
 * nodes and elements only. The screenshots and the license text are embedded
 * in the page (generated/help-assets.ts), so both work without a network.
 */
import { el } from './dom';
import { LICENSE_TEXT, MANUAL_IMAGES } from '../generated/help-assets';
import { ANALYSIS_SUPPORT, supportAreas, supportCatalog } from '../model/support-catalog';
import { supportLabel } from '../model/support';

/** A manual section: a title, short paragraphs or steps, and screenshots with captions. */
interface Section {
  id: string;
  title: string;
  intro?: string;
  steps?: string[];
  notes?: string[];
  figures?: Array<[string, string]>;
}

/**
 * The manual, task by task. Text markup: **bold** for names of controls,
 * `key` for keys. Figures name a file of docs/img/manual (captured from the
 * application by scripts/manual-screenshots.mjs).
 */
const MANUAL: Section[] = [
  {
    id: 'first-network',
    title: 'Your first network, step by step',
    intro: 'Two PCs, a switch and a router, from an empty model to an answered ping. Nothing you do here can break anything: `Ctrl+Z` takes back each step.',
    steps: [
      '**Add the devices.** On the start screen choose **New model**, then **+ Add device**. In the form on the right choose its **Type**, *Endpoint*, and write its **ID**, `pc1`. The type decides what a device can do; the ID is its name in the model. Add three more with **+ Add** beside *Devices* in the object list: `pc2` (*Endpoint*), `sw1` (*Switch*) and `r1` (*Router*).',
      '**Connect them.** In the Physical view, right-click `pc1`, choose **Connect from here** and click `sw1`. Leave **Create a port on each end** ticked and press **Create physical link**. Do the same from `sw1` to `r1` and from `r1` to `pc2`. Every cable now ends at a port of its own (`eth0`, `eth1`): addresses and VLANs belong to ports, so a cable without them carries nothing between PCs and routers.',
      '**Give the switch its VLAN.** Select `sw1` and open **Interfaces & VLANs**. Under both ports write `1` in **VLANs**. A switch joins ports of the same VLAN; until its ports have one, **Problems** lists an error for each.',
      '**Give the ports addresses.** Select each device, open **Interfaces** (**Interfaces & VLANs** at the router), then the port, and write under **Addresses**: `pc1` `eth0` 10.0.1.10/24, `r1` `eth0` 10.0.1.1/24, `r1` `eth1` 10.0.2.1/24, `pc2` `eth0` 10.0.2.10/24. The number after the slash is the prefix length: it says which addresses are on the same subnet. Without it a device has no neighbours.',
      '**Tell the PCs the way out.** The PCs are in two subnets, so each needs the router’s address on its own side. Select `pc1`, open **Management** and set **Default gateway** to 10.0.1.1; for `pc2` set 10.0.2.1. A router needs no gateway for subnets it is connected to.',
      '**Look at Problems.** The **Problems** tab on the right should list no error, and one warning: `sw1` has not decided about multicast snooping. That is a choice for multicast traffic; it changes nothing here.',
      '**Trace the path.** Choose **Analyze → Trace path…** (`T`), enter `pc1` in **From** and `pc2` in **To**, and press **Trace path**. The path is marked in the diagram: through `sw1` and `r1` to `pc2`. If it stops somewhere, the answer names the device and the reason.',
      '**Send a ping.** Choose **Simulate → Start simulation…** and press **Start**. The network boots first: wait until the simulated time under the diagram is past 5 seconds (a ping sent earlier times out, because the ports are not up yet). Click `pc1`, choose **Send network packets…**, then **Delivery** *Unicast*, **To** `pc2` and **Protocol** *ICMP (ping)*, and press **Send**. Dots show the ARP question, the echo request and its reply; the result says *answered*. **Exit simulation** brings you back to editing.',
      '**Save it.** **File → Save model as…** (`Ctrl+Shift+S`) writes the model as a YAML file on this computer.',
    ],
    notes: [
      'To see what a mistake looks like, remove the default gateway of `pc2` and trace again: the request arrives, but the answer has no way back. `Ctrl+Z` repairs it.',
      'Next: *Select and edit objects* and *Create connections* explain the forms, *Read a path trace result* the answers. **File → Open example** has finished networks to look at; *Private house* is a good one to begin with.',
    ],
  },
  {
    id: 'open',
    title: 'Open or create a model',
    intro: 'A model is a YAML file that describes your network. The start screen offers three ways to begin:',
    steps: [
      '**New model** starts an empty model. Add objects with **+ Add** in the object list on the left.',
      '**Open model…** opens a `.yaml` / `.yml` file from this computer. You can also drop a file anywhere on the page.',
      '**Load example**: choose a built-in example, listed by category, and press **Load**.',
    ],
    notes: [
      'The same commands are in the **File** menu at any time, the examples under **File → Open example**, grouped by category, each with its title and what it shows. If the current model has unsaved changes, NetAtlas asks first. Files are read locally; nothing is uploaded.',
      'A dialog has a **Help** button in its title row: it opens this manual at the dialog’s chapter, over the dialog. Closing the manual returns to the dialog with everything you typed in it.',
      'NetAtlas is this one HTML file: open `netatlas.html` (the built file, not `src/index.html`) in Chrome, Edge, Firefox or Safari. It needs no server, no installation and no network connection, so it also works on a computer without one.',
      'A link can open a model too: see *Share a model as a link*.',
      '**File → Close model** returns to the start screen; with unsaved changes it offers to save first, to discard them or to cancel.',
      'A confirmation that deletes or replaces something opens with the keyboard on **Cancel**, so a stray `Enter` does nothing. Short messages (“Saved …”) appear at the bottom of the diagram for a few seconds, longer ones for longer; they wait while the pointer is over them.',
    ],
    figures: [['start', 'The start screen: New model, Open model… or Load example.']],
  },
  {
    id: 'save',
    title: 'Save or export a model',
    steps: [
      '**File → Save model as…** (`Ctrl+Shift+S`) saves the model under a name and in a place you choose, and links the model to that file.',
      '**File → Save model** (`Ctrl+S`) then updates the linked file without asking. In browsers without a save picker (Firefox, Safari), *Save model as…* downloads a copy instead.',
      '**Export → Export view as PNG…** or **Export view as SVG…** saves the view on screen as a picture: the whole diagram, with its legend and networks overview, in the theme you see (Light or Dark). The picture looks the same in any viewer, whatever that viewer\'s own light or dark setting.',
      '**Export → Export as draw.io…** saves the whole model as a draw.io file (`<model>.drawio`) that draw.io (diagrams.net), its desktop app and its Confluence, Jira and VS Code integrations open and edit: a Physical and a Logical page, then a page per saved view (drawn as opening the view shows it), in light colours, each with its legend and networks overview on a layer of its own. Devices, groups and hosts are containers with their rows and ports, cables and relations are lines fixed to their ports, the Logical page has one layer per protocol, and each object carries its tooltip and data (*Edit Data*). A documentation link is the object’s link; several are one small link icon each.',
      '**Export → Design report → HTML…** saves the whole model as one HTML file (`<model>-design-report.html`) for a design review, to read in any browser or print: a summary, the Physical and Logical diagrams and each saved view with their legends, then locations, the device inventory, addressing per VRF with DHCP scopes and conflicts, the VLAN plan, spanning tree and aggregates, routing protocols, adjacencies, static routes and routing policy, services, security policies and VPNs, multicast and non-IP interconnects, traffic demands with their bottleneck, single points of failure, failure domains and experiments, consistency findings, what the model leaves unknown, and every documentation link.',
      '**Export → Cable and port plan → HTML…** saves one HTML file (`<model>-cable-plan.html`) for installation and testing: every cable with both ends (location, device, port, speed, duplex, VLANs, addresses, label text), every port cabled or free, build sheets per rack, a bill of materials, a test plan with columns to sign, and the facts the model lacks. **Cable list (CSV)…** and **Port list (CSV)…** save the cables and the ports as tables for spreadsheets, label printers and test tools. Free-form attributes (length, connector, serial …) appear in their own `attr:` columns.',
      '**Design report → PDF…** and **Cable and port plan → PDF…** save the same documents as PDF files (`<model>-design-report.pdf`, `<model>-cable-plan.pdf`), A4, with a cover, a table of contents with page numbers, bookmarks for every section, page numbers in the footer, table headers repeated on every page and the diagrams as vector graphics: sharp at any zoom, their text searchable. NetAtlas writes the PDF itself, in the page.',
    ],
    notes: [
      'A small dot on the file name in the status bar means that there are unsaved changes.',
      'Only Chrome, Edge and other Chromium-based browsers can write to a file you choose. In Firefox and Safari the copy is downloaded into the downloads folder and is not linked: *Save model* stays unavailable and the status bar says so. A model with validation errors lists them first; the button then reads **Download anyway**.',
      'Everything in the file survives opening, editing and saving: attributes no diagram shows, keys NetAtlas doesn’t know, comments, key order and quoting. Indentation becomes 2 spaces.',
      'The draw.io export goes one way: changes made in draw.io don’t come back into the model. It holds what the diagrams and the saved views draw (a view’s zoom aside; a view that shows no device gets no page, and the message names it), not analyses, simulations, demands or experiments, and not the model’s YAML. draw.io measures text with its own fonts, so a long label can wrap a little differently; a shape moved there is joined by straight lines. A PDF made by draw.io loses the links and tooltips; Visio can’t open the file. The file carries each object’s tooltip and data (addresses, MAC addresses, VRFs, descriptions), so it holds more than a picture; a relation’s attributes are left out. A documentation link opens from draw.io only when it is absolute (or `doc_base` makes it so); a relative one is named in the tooltip.',
      'The design report and the cable and port plan describe the model as configured: every result is a static analysis of what the model states, not a measurement of a running network, and a value the model leaves out shows as “—”. They are single HTML files that run no script and load nothing; they carry addresses, descriptions and free attributes, so share them as you would the model. Free attributes are printed exactly as written, so never keep a secret in them; a service’s secret is printed only as its placeholder (`<radius-secret>`), and Wi-Fi passphrases and a relation’s attributes are left out. The format has no keys for a cable’s length or connector, transceivers, rack units, hardware models or serial numbers: write them as free attributes (`attrs`) and both documents show them.',
      'A PDF has the same content as its HTML file. It is A4 only and uses the PDF viewer’s built-in fonts (Helvetica and Courier), which hold Latin text: a character they lack, such as other scripts or emoji, prints as a mark like `<U+4E2D>`, and so does an invisible or direction-changing character. A documentation link is a link only when it is an absolute `http`, `https` or `file` address; its address is printed beside it.',
    ],
    figures: [
      ['file-menu', 'The File menu: new, open, save and close a model; Open example opens a submenu of the built-in examples, grouped by category.'],
      ['export-menu', 'The Export menu: Export view as PNG…, Export view as SVG…, Export as draw.io…, Design report and Cable and port plan (each opens a submenu: HTML… or PDF…; here the design report’s is open), Cable list (CSV)… and Port list (CSV)….'],
    ],
  },
  {
    id: 'views',
    title: 'Navigate the Physical and Logical views',
    intro: 'Every model has two diagrams. Switch between them in the **View** group of the toolbar.',
    steps: [
      '**Physical** (`P`) shows devices, ports and cables, inside their locations.',
      '**Logical** (`L`) shows relations such as tunnels and routing sessions, networks and loopbacks.',
      'Drag the background or use the arrow keys to pan (with objects selected in the Edit workspace, the arrow keys move them instead). Zoom with the mouse wheel, `+` / `−`, or **Fit** (`0`) to see everything. From far away each box shows only its name and icon, as large as it can, and the titles of groups are larger too; zoom in for addresses, ports and labels. Exports always have every text.',
      'By keyboard: `Tab` or `F6` brings you into the diagram, and a **ring** shows the object you are on (the selected one, else the one in the middle). An arrow key goes to the nearest box, group title, cable or relation in its direction, `Page Down` / `Page Up` to the next / previous one from top to bottom (every object is reached this way), `Home` / `End` to the first / last. `Enter` or `Space` does what a click does: it selects the object (with `Shift` it adds a device, network or bus to the selection), in Analyze it turns a device or cable off or on, in a simulation it opens its menu. `Shift+F10` or the Menu key opens the menu of a right-click. `Ctrl` + an arrow key moves the object by 10 (`Shift` too: by 50). `Esc` takes the ring away (one you have not used yet does not hold up what `Esc` does otherwise): the arrow keys pan or move the selection again, and `Enter` brings it back. A press of the pointer takes it away too. The view follows the ring, a screen reader hears each object’s name, type and state, and no export shows the ring.',
      'Hover over an object for a short summary. A selection is kept when you switch views; when the other view does not draw the object, its header in **Edit** says so and **Show in Physical** (or **Logical**) takes you to it.',
      'Every address is written in the diagram. A device\'s box lists its interfaces, each with its name and then its addresses (IPv4, then IPv6), VLAN, VRF, MAC address and tunnel ends. Networks show their prefix, cables their cable ID, and addresses kept in attributes (such as a VRRP virtual address) are written next to their object.',
      'Every relation starts at the **port** of the interface it names: a solid bar on the side of the device box, beside that interface\'s row, with the interface\'s name next to it (for a tunnel also its source, after `src:`). A relation that names only the device starts at the hollow port beside the device\'s name. In the physical view a cable ends at the port it is plugged into, and the member ports of a LAG sit in a bracket named by the LAG.',
      'Point at an interface, a relation or a cable to see what belongs together: the interface\'s row, its port and every relation and cable attached to it are outlined. Selecting a relation or cable highlights the interfaces at both of its ends.',
    ],
    notes: [
      'If moving objects by hand makes labels or boxes overlap, a note over the diagram says so; **Auto-arrange** places everything without overlaps again.',
      'The toolbar is always one line. In a narrower window, Auto-arrange becomes one **Arrange** menu and the filters one **Filters** popover; Export, Find, Help and Edit move into the **⋯** menu, and in a window under about 1,000 px wide the menus go into **☰ Menu**. A button that hides a setting other than the default says so.',
      'In a small window (about 640 px high or 720 px wide or less, as at 800 × 600 or 200 % zoom) the Edit workspace shows one region at a time: the **Diagram · Objects · Inspector** tabs switch between them, and **Edit** with the selection’s name opens its form. A command that needs another region (Find, Connect, **+ Add**) brings it to the front.',
    ],
    figures: [
      ['physical', 'The physical view. Toolbar at the top, the object list (Objects) on the left, diagram in the middle, panels (Edit, Details, Legend …) on the right.'],
      ['logical', 'Part of the logical view of a metro ring: routers with their loopbacks, and the iBGP, LDP and RSVP-TE relations between them.'],
      ['addresses', 'A router in the logical view: each interface with its addresses, VLAN, VRF and tunnel ends.'],
      ['ports', 'A branch router: GRE and OSPF leave from the port beside Tunnel10, the relations bound to the router as a whole from the hollow port beside its name.'],
    ],
  },
  {
    id: 'theme',
    title: 'Choose a light or dark theme',
    steps: [
      'NetAtlas opens in the **Dark** theme. The theme switch at the right end of the toolbar toggles between **Dark** and **Light** (also with `Enter` or `Space`).',
      'Its tooltip says which theme is in effect and what a press does. The whole application and the diagram change at once; your selection, zoom and layout stay.',
      'NetAtlas remembers your choice in this browser. It is never stored in the model file.',
    ],
    figures: [['theme', 'The theme switch with its tooltip, in the dark theme (the default).']],
  },
  {
    id: 'find',
    title: 'Find and filter objects',
    steps: [
      '**Find → Find in diagram…** (`/`) opens a search bar over the diagram. Type an ID, label, address, prefix, protocol, a route\'s prefix or next hop, or a VLAN (`vlan 20` finds the cables carrying it); press `Enter` or click a match to select it. A **note** (description) or an **attribute** value is found too (a serial number, a word of the note), listed after the matches of a name. `Esc` closes the bar.',
      '**Find → Filter object list…** shows a filter box above the object list on the left. It narrows the list only; the diagram is not changed. It matches the name, the id, the note and the attributes. `Esc` or **×** clears it.',
      'The **Filters** group in the toolbar (in a narrower window, the **Filters** popover) chooses what the diagram shows: **Devices ▾** for some devices only, **Device types ▾** for some types of device, and switches for labels, groups, networks and routes. Nothing is deleted, and positions in a filtered view are temporary.',
      '**Device types ▾** lists the types the model uses, each with its number of devices (a type the model does not use is left out); a Switch with Layer 2 and Layer 3 switches has both under it. Untick a type to hide its devices and what only they connect; the other devices stay where they are. **Select all** and **Clear** tick or untick every type; the button and the status bar say what is shown (*Device types: 3 of 8*).',
      'The two filters combine: the diagram shows the selected devices whose type is ticked. A device hidden by its type stays ticked in **Devices ▾**, marked *hidden: type Server off*; ticking its type again brings back exactly the view before. With every device and type shown again, the complete diagram returns with its saved positions.',
    ],
    figures: [
      ['find', 'Find in diagram: matches are listed as you type.'],
      ['filter-list', 'Filter object list: only the entries that contain the text stay listed.'],
      ['device-types', 'Device types ▾ for the example enterprise-campus.yaml: Layer 2 switches unticked under Switch, the other types shown, each with its number of devices.'],
    ],
  },
  {
    id: 'edit',
    title: 'Select and edit objects',
    steps: [
      'Click an object in the diagram or in the object list (**Objects**, on the left). The **Edit** tab on the right opens it; **Details** gives a read-only summary.',
      'Type in a field. A change applies when you press `Enter` or leave the field. Undo and redo with `Ctrl+Z` / `Ctrl+Y` or the arrows in the toolbar.',
      '**+ Add** next to a section of the object list adds a device, network, group or protocol (a new device starts at its **Type**). A new device, network or group appears in the middle of the diagram as you see it now, or at the nearest free spot beside it, and **Duplicate** puts the copy next to the original when that is in view (else in the middle): the view does not move. Whatever you add (also an interface, a route, an address …) is selected, scrolled into view, and the cursor is in its first field with the proposed text selected: just type. `Ctrl+Z` right away takes it back. On **Links** and **Relations**, **+ Add** opens a draft, as Connect does: nothing is written until both ends (and a relation’s protocol) are chosen and you press **Create physical link** or **Create relation**.',
      'A device’s form starts with **Identity**, open; everything else is in categories folded to one line that says what is in them (a device’s main job first, then **Interfaces & VLANs**, **Routing**, **Services**, **ACL / firewall policy**, **NAT rules**, **Configuration** and **Simulation & attributes**; only those that suit the device, under the names that suit it: **Ports**, **Virtual NICs**, **Management**). A device that routes nothing has **Management**: its default gateway and static routes, no routing protocols. A value the device can’t use, left from a type change, stands under **Not used by this device** with its **Remove**. A click opens one, and its **ⓘ** says what it is for. A feature such as the ACL / firewall policy, NAT or a service has one main switch: off (or never stated) shows only the switch and writes nothing; on shows its details. A field’s hint belongs to its **ⓘ** button: point at it, or click it to keep the hint open (`Esc` or a click elsewhere closes it). With the keyboard, the hint shows while you are in the field; a field with an error shows it too. A field that needs a value says *required*. An empty field shows its default (*10 (default)*). A problem is shown once: at its field, or as a count on the folded category that holds it (a click opens it), or in the list under the header.',
      '**Duplicate** copies an object under a new ID (a cable or an interconnect has none: a copy would join ports that are taken). A copied device leaves out what two devices can’t share, such as its IP and MAC addresses, and says so; a part the copy would be wrong without stays. **Delete** asks first and can be undone; `Delete` on the diagram does the same for the selected object. A device goes **with its cables** and a group’s members move to its parent unless you delete the object alone. Both buttons are at the top of the Edit tab, and on the row under the pointer in the object list (also on the focused row, and on the selected row of a touch screen).',
      'To see one device with what it connects to, open its **Device view**: press `V` with the device selected, choose **Device view…** in its right-click menu or the command palette, or press the Device view icon at the top of its Edit tab (beside **Duplicate**). A pop-up shows the device in the middle with everything the model says about it (type, label, role, group, management address, router ID, notes, documentation links and every attribute), and each neighbour as a small card with its type and the address it has on that connection (*L2 only* when it has none). The line names both ports, with `×2` for parallel cables or an aggregate. **Physical** shows the cables, **Logical** the relations with their protocols and the peer’s session address. Click a card (or `Enter` on it) to put that device in the middle; **← Back** returns. **Show in diagram** closes the pop-up and selects the device; `Esc` closes it. **Save picture ▾** beside it saves the drawing as a PNG or SVG, in the theme on screen like **Export view as…**, named after the model, the device and the view (`campus-core1-physical.png`). Nothing in the model changes.',
    ],
    notes: [
      'The Edit tab marks what is selected with **▸ Selected** and a bar on the left: the object\'s header, the selected interface\'s card, or, when you clicked a line of the diagram such as an address, VLAN or VRF, that very field. It scrolls there if needed.',
      'The **Problems** tab lists every error and warning; click one to go to the object.',
      'A device, cable, network, group, relation or interconnect can have **documentation links** (**Documentation link** at the top of its **Identity** section, never folded: each an `http:`, `https:` or `file:` URL, or a path relative to the model\'s **Link base URL** in its settings). **+ Add link** adds another row, **×** removes one; an empty row offers the links already used in the model (the most used first): type to filter, pick one with the arrow keys and `Enter`. **Open ↗** beside a link, or **Open documentation** in the form\'s header, opens it in a new tab. The diagram shows a small link icon on the object, drawn as two stacked boxes when it has several links: point at the icon to see the URLs, click it to open the link, or, with several, to choose one from a menu (arrow keys, `Enter`, `Esc`). **Open documentation link of selection** in the command palette does the same.',
      'An object that has a **note** (a description) shows a small pencil **✎** beside the place of its link icon, on the screen only (never in an export), and a ✎ in its Objects-list row. Hover the pencil to read the note; click it to select the object and open its **Details**. Hovering the object itself shows the note\'s first line. In a **device**\'s form the **Notes** section comes right after **Identity**, open when there is a note. **Attributes** (formerly *More*) holds your own data: a value with an IP, prefix or MAC is drawn on the diagram, every value is in **Details**, the design report and the cable and port plan, and Find searches them.',
      'A **cable** (a link, or a point-to-point interconnect) can have **Parts** — passive things on the cable from end A to end B: **connectors**, **cable segments** (a medium and a length), **adapters** and **media converters**. The **Parts** section of its form shows them as a chain *A — part — part — B*: **+** between two parts adds one (Connector, Cable segment, Adapter or Media converter), a click on a part opens its small form, **Replace with…** changes its kind and **Remove** takes it out. In the diagram, converters and adapters are small pills (**⇄ mc-a**) on the cable, connectors ticks, and each stretch between converters has the colour and line pattern of its own medium; a click on one selects that part in the chain, and a part chosen in the chain is highlighted in the diagram. **Right-click a cable → Insert media converter…** puts a converter pair (or one converter) and the fibre between them on a copper cable in one step: end, multimode or single-mode, one or a pair; Undo takes it back at once. A point-to-point interconnect’s cable can **divide** (a Y cable, a breakout): **+** at the end of its chain also offers **Split**, which asks for the port of a second leg. The cable is then drawn as a trunk to a small **fork** block and a line to each leg’s end; the **Parts** section shows the trunk, the split and one chain per leg (**Add leg**, **Remove leg**, **Remove split**, which asks which leg the cable keeps), and a click on a leg, its parts or the fork selects it there. Data moves only between the first endpoint and each leg’s end, never from leg to leg. Cables without parts are drawn as before. The **Device view** names a cable’s parts on its line from the device outward (*via mc-a, mc-b*; all of them in its tooltip), and a split cable reaches one neighbour per leg from its trunk end, but only the trunk end from a leg’s end. **Export as draw.io…** draws the parts and the fork as the diagram does, each with its tooltip; the cable and port plan and the design report list them.',
      'To find the way to add a link: select an object that has none, and a faint dashed link icon appears at its corner (*Add a documentation link*). A click on it opens the **Edit** tab with the first link field ready. The icon is only an invitation on the screen: it is not in any export, and not shown in a view-only model or during a simulation.',
      'To give relative links one folder, set the **Link base URL**: **Edit** tab with nothing selected → **Edit model settings** → **Link base URL**, e.g. `file:///srv/netdocs/` or, on Windows, `file:///C:/myfolder/` (for `C:\\myfolder\\`: the drive letter, forward slashes, three slashes after `file:`; a `\\\\server\\share\\` folder is `file://server/share/`). A link `runbooks/a.pdf` then means `file:///C:/myfolder/runbooks/a.pdf`.',
      'To put a free attribute on the diagram, name its key under **Edit model settings** → **Attributes on the diagram** (it offers the keys your devices and cables use; the model keeps them in `show_attrs`). A device draws `serial FDO2231X0AB` in its box, in both views, and a cable `length 3 m` under its label (with cable labels on), in the order you chose; a long value wraps, the box grows, and the exports draw the same. An attribute that holds an address is always drawn; a key an object lacks draws nothing. Changing it never makes an analysis result outdated.',
      'With several links, the diagram, draw.io, the design report and the cable and port plan (HTML and PDF) keep every one: the SVG export draws one small hyperlink icon per link, draw.io one link cell per link, and the documents list them all. A PNG has no links.',
      'Drag the grip on the side panel\'s left edge to make it wider or narrower (double-click resets it), or focus it with `Tab` and use `←` and `→`. The width is remembered in this browser.',
    ],
    figures: [
      ['edit', 'The Edit tab of a device: the header with Duplicate and Delete, Identity with its “Hostname, group, notes, link” line, then the categories, each folded to one line.'],
      ['cable-parts', 'The Parts of lab-setup’s cable to the motion controller: the RJ45 connector J2, a media converter, 80 m of multimode fibre (patch-1), a converter back to RJ45; the first converter, clicked in the diagram, selected with its form.'],
      ['cable-split', 'A split cable in lab-setup: the console Y-cable from the motion controller (RJ45 connector J1, 2 m flat cable) splits at y1 into a DB9 leg and a leg through an RS-232/USB adapter to the PC; the adapter, clicked in the diagram, selected with its form.'],
      ['device-view', 'The Device view of core1 in enterprise-campus.yaml: its facts in the middle, its neighbours with their kind and address, the two ports on each line.'],
      ['quick-actions', 'Duplicate and Delete on the row under the pointer in the object list.'],
      ['edit-mark', 'An address clicked in the diagram: the Edit tab marks that address of the interface.'],
    ],
  },
  {
    id: 'routes',
    title: 'Static routes and port VLANs',
    steps: [
      'Select a router (or a host) and open the **Edit** tab. Under **Static routes**, **+ Route** adds a route: enter the **Destination prefix** and the **Next-hop address**, or pick an **Exit interface**, or switch **Blackhole** on. A higher **Administrative distance** makes a floating backup; **⧉** duplicates a route. A floating backup takes over only when the better route\'s own interface goes down: a next hop that fails behind a switch leaves the route in use (a static route has no tracking), and its traffic is lost.',
      'In the **Logical** view each device shows its routes as a route table in its box, one line per route. A dotted line with an arrow leads from a route to the interface its next hop belongs to. The **Routes** switch in **Filters** hides them; nothing moves.',
      'Select a port: its **VLANs** say what it carries. One VLAN makes an **access port**, several a **trunk**. Type a VLAN or a range (`30-39`) and press `Enter` or a comma; while you type, the model\'s VLANs are offered with their names (`↑` `↓`, `Enter`). `Backspace` in the empty field removes the last one, **×** any one.',
      'A trunk has a **Native VLAN** (untagged; *None*: every VLAN tagged). A Layer 3 switch\'s port can be a **Routed port** instead. The mode is written beside the field: *Access · VLAN 10*, *Trunk · 10, 20 (native 10)*, *Routed*.',
      'On a Layer 2 switch, **Out-of-band** makes a port its management port: it gets an address and a VRF instead of VLANs. An access port\'s **Voice VLAN** is under **More**.',
      'A switch port needs its VLANs: without them it is an error at the field and in **Problems**. **Same as …** copies a neighbouring port\'s VLANs, **VLANs of the connected port** the far end\'s. **Edit several ports…** on a device gives the ports you choose the same VLANs in one step (see *Many ports at once*). A **routed port** of a Layer 3 switch works as a router interface: it has no VLANs but an IP address of its own, and it routes instead of switching.',
      'A **VLAN interface** (`Vlan10`) is bound to every port of its VLAN by itself: its **Bridge ports** are listed, read-only. On a router, a port without VLANs is routed; its subinterfaces (`ge-0/0/2.10`) tag their VLANs on it.',
      'The **Physical** view writes each port\'s VLANs under its name: `A 10` (access), `T 10,20 · N 99` (trunk, native 99); trunks have a thick frame.',
    ],
    notes: [
      'NetAtlas checks the routes and the VLANs: a next hop that isn\'t connected or doesn\'t resolve, an exit interface that can\'t forward, access ports in different VLANs, trunks with different lists, a native VLAN mismatch … Each finding is in the **Problems** tab with its check, and at its field in the Edit tab.',
      'In the simulation, a VLAN a port doesn\'t allow is dropped, and untagged frames between ports whose native VLANs differ leak into the other VLAN; the log says which.',
    ],
    figures: [
      ['routes', 'The branch router in the logical view: its route tables (default table and the guest VRF) and the dotted lines to the next hops.'],
      ['port-vlans', 'A trunk port in the Edit tab: its VLANs as chips, the field to add more, its native VLAN and the badge Trunk · 10, 20, 99 (native 99).'],
      ['tagging', 'A router-on-a-stick in the physical view: the router\'s routed port tags its subinterfaces\' VLANs (R · T 10,20,30), the switch\'s trunk has VLAN 99 native (T 10,20,30,99 · N 99).'],
    ],
  },
  {
    id: 'checks',
    title: 'Find inconsistencies',
    steps: [
      'Open the **Problems** tab. **The file** lists what breaks the format; **Consistency checks** lists where the network the model describes contradicts itself: MTUs, speeds or duplex that differ across a cable, addresses in different subnets, a duplicate router ID, OSPF or BGP parameters that disagree, a tunnel that doesn\'t fit its underlay …',
      'Each finding shows its **severity**, its **check id** and the objects it concerns. Click a finding to open its object in the Edit tab, where the message is at the field; click an object to select it. The **Errors**, **Warnings** and **Info** buttons narrow the list.',
      'To switch a check off or change its severity for this model, press **Change in the model settings** (or **Edit model settings** in the Edit tab) and choose under **Consistency checks**. The choice is written to the model\'s `checks:` section.',
      'The **Problems** tab shows the findings by kind (contradictory configuration, missing information, potential risk), each with its possible consequence, its evidence and a next step. Nothing is fixed for you.',
    ],
    notes: [
      'A check only compares what the model writes down: an interface\'s **MTU**, a link end\'s port **speed** and **duplex**, a device\'s **router ID** and **AS number**, protocol parameters in a relation\'s attributes. Where a value is missing, nothing is assumed.',
    ],
    figures: [
      ['problems', 'The Problems tab of a model with a deliberate mistake for every check: the file has no problems; the findings with their check id, the severity filter and the check the model changes.'],
      ['checks', 'Model settings → Consistency checks: each check with its default severity and what this model makes of it.'],
    ],
  },
  {
    id: 'palette',
    title: 'Use the command palette',
    steps: [
      'Press `Ctrl+K` (`Cmd+K` on a Mac), or choose **Find → Command palette…**. A search field opens over the window.',
      'Type a few letters of what you want: a command (**save**, **logical view**, **addressing**, **focus** …) or an object of the model (a device, interface, cable, network, relation, route or location, by name, id or address). The letters need not be next to each other: `adrsng` finds *Addressing*.',
      'Move with `↑` and `↓`, press `Enter` to run the command or select the object in the diagram, `Esc` to close. Each command shows its shortcut; one that can\'t run now is greyed out with the reason.',
    ],
    notes: ['With nothing typed, the entries you used last come first.'],
    figures: [['palette', 'The command palette: “focus” typed, with Focus…, the hop commands and Exit focus; an unavailable one says why.']],
  },
  {
    id: 'focus',
    title: 'Focus on a part of the network',
    steps: [
      'Select a device, interface, cable, network, relation or location, then press `Shift+F` or choose **Analyze → Focus…**: the **Focus** window opens beside the diagram, in whichever workspace you are, and focuses on the object at once. (The **◎ Focus** button under the diagram focuses without the window.)',
      'The diagram shows only that object and what is one hop away: along cables in the **Physical** view, along relations in the **Logical** view. Choose 1, 2 or 3 **hops** in the window, or **−** and **+** in the banner across the top.',
      'Or show what the selection takes part in, when that applies: its **VLAN**, its **VRF**, its **Application and service dependencies**, its **Multicast group**, or its **PTP timing domain** / **NTP time sources**. These show configured structure, not observed traffic: being shown together is no proof that devices reach each other.',
      'Press **Exit focus** (in the window or the banner) or `Esc` in the diagram to see the complete diagram again, exactly as before.',
    ],
    notes: ['Focus is a view aid, not an analysis: it changes what is drawn, never what an analysis evaluates or what a simulation runs. A result of Analyze can use it too (**Show only relevant objects**). Positions you change while focused are temporary and not saved; an export shows what is on screen, with a *Focus* note.'],
    figures: [['focus', 'Focus on the firewall in the physical view, one hop: the banner with the hops and Exit focus, and the Focus window.']],
  },
  {
    id: 'protocols',
    title: 'Run routing protocols on a device',
    steps: [
      'Select a router, Layer 3 switch, firewall, load balancer or gateway. Its **Protocols** card lists what it runs.',
      'If its relations use a protocol it doesn’t run, a suggestion such as **+ Enable OSPF · used by ospf-13** enables it with one click. Otherwise choose one under **Enable a protocol…**.',
      'An interface that no OSPF relation ends at (a loopback, a user network) has its **Area** and **Passive** on its own card. A redundancy group\'s timers, preempt delay and tracked interface are under its **More…**.',
      'Fill in what the protocol requires: BGP’s **Local AS number**, OSPF’s **Router ID** (a loopback such as `lo0`, or an IPv4 address), IS-IS’s NET. Until then they are errors, here and in Problems.',
      'For VRRP or HSRP, open the interface and press **+ VRRP group**: its group number, virtual IP and priority. **Authentication** (VRRP, HSRP and GLBP) shows its key, a secret reference, once it is on; every member must use the same. Preemption is on for VRRP and off for HSRP, GLBP and CARP; the relation’s `preempt: true` or `false` changes it.',
      '**Disable** removes a protocol and its values, after listing them; Ctrl+Z brings them back.',
      'BGP passes a route learned from an internal peer to no other internal peer (iBGP split horizon): the iBGP speakers of an AS need a full mesh of sessions, or a route reflector. On an iBGP relation, the reflector’s end has **Route-reflector client** (*true*: the other end is its client) and, for redundant reflectors of one cluster, **Cluster ID**. Each router installs one best BGP path per prefix.',
      'Without a written `cost` on a relation, the IGPs cost a link as real devices do: OSPF 100 Mbit/s ÷ the port’s speed (at least 1), IS-IS 10, EIGRP its composite metric from bandwidth and delay; RIP counts hops. Up to 4 equal-cost paths are used (a device’s `max_paths` changes that). A written `cost` (or `distance`) wins.',
      '**Routing policy** (a collapsed line on BGP, OSPF, IS-IS, EIGRP and RIP) says what the device advertises: by default every connected network, else the prefixes under **Advertise**; a **Default route** (always, or only while it has one); what it **Redistributes**; and the ordered **Import** and **Export** rules (**+ permit rule**, **+ deny rule**; action, prefix, peer, the lengths and BGP’s local preference or prepend under **More**). The first matching rule decides; a route no rule matches is denied. OSPF and IS-IS flood what they learn: they have **Import** rules only, which decide what the router installs.',
    ],
    notes: ['The router ID and the AS number are written in the device’s box only while a protocol uses them. Nothing is filled in for you. The path trace and the simulation apply the routing policy alike; a hop’s **Why?** names a route’s origin, AS path, local preference and the rules on its way.', 'A router, a switch (Layer 2 or Layer 3) or a firewall has an **ACL / firewall policy** category too, with its main switch: turning it on writes only that the policy is enabled; then choose the **Default action** (nothing is chosen for you). Its **Communication matrix** lists its rows in order (id, action, addresses, protocol, port, direction; the other fields under **More**, each explained in its tooltip): the first row that decides wins, else the default action. Switched off, it filters nothing and its rows are kept; not stated, its traffic is not evaluated. Every device that routes has a **NAT rules** category of its own, below the policy, with its switch; on and without rules yet, **Add the first NAT rule…** opens the same editor. An empty field is never ANY: the row is not evaluated until it is filled in. The path trace, the checks, the design report and the simulation decide by the same rows and name the row that decided (a DENY_REDIRECT row sends the traffic out of its egress port to the device at the far end of that cable); what is not evaluated (a firewall without a policy, a row with an empty field) passes in the simulation, marked, and is indeterminate in the checks. On a Layer 2 switch the rows decide the IP traffic it bridges, its ports as ingress and egress, and **Stateful** is a toggle, off by default. A firewall or Layer 2 switch whose policy is on and has no rows yet offers **Propose rows from relations…**: the rows that would permit what the model’s relations carry through it, each to review and tick; the ticked ones are added (a missing default action becomes deny), in one undo step. Nothing is added by itself.'],
    figures: [['protocols', 'r3’s Protocols card: the suggestion to enable OSPF, BGP with its AS number, and Enable a protocol.']],
  },
  {
    id: 'proxy',
    title: 'Set up a proxy',
    steps: [
      'Add a device of the type **Proxy** and open its **Proxy** category in the **Edit** tab. (A server, VM, container or firewall can run a proxy too: switch it on under **Services**.)',
      'Choose the **Mode**. A **Forward proxy** opens web connections for its **Clients**: enter its **Listener port** and the devices that use it. A **Reverse proxy** stands in front of servers: press **+ Add published service** and enter its port and its **Servers**.',
      'A forward proxy may be limited: with **+ Add allowed destination** it opens only the addresses and ports you list. An **Upstream address** names a parent proxy.',
      'Trace path from a client to a web server (`tcp/443`) shows both connections: the client’s to the proxy, and the proxy’s own. The simulation sends them the same way, and says why the proxy refused one.',
    ],
    notes: ['Only TCP ports 80 and 443 of the listed clients go through a forward proxy. A proxy forwards no packets: everything else needs a route.'],
  },
  {
    id: 'rulesets',
    title: 'Edit the ACL and firewall rows and the NAT rules',
    steps: [
      'Select a router, a switch or a firewall and open its **ACL / firewall policy** category in the **Edit** tab and switch it on. It shows the policy (enabled, default action, zones, filter groups) and the communication matrix in one line: how many rows there are and how many have a problem. The rows are not edited in the card: press **Configure communication matrix…**. **Remove policy** is at the end of the card; it keeps the rows.',
      'The **NAT rules** have a category of their own on every device that routes; its line says how many rules there are and how many have a problem. Switched on, it has **Configure NAT rules…** (with none yet, **Add the first NAT rule…**). The NAT editor works like the matrix’s: the same table, **Search**, **Filter…**, **Columns**, **Legend**, **Hosts…**, **Export…** (`.xlsx`, CSV) and **Import…** with its review. The NAT rules are simulated only while NAT is on; off, they are kept and exported.',
      'A **NO_NAT** row leaves traffic untranslated, for example what goes into a VPN: put it above the source NAT row it is an exception of. An interface as `translation-ip` hides the traffic behind the address that interface has at the time. `ANY` as `p-type` translates every protocol, without ports. In the communication matrix, `ipsec:<peer>` as `ingress` means that the traffic came through that IPsec peer.',
      'You do not name inside or outside interfaces: NetAtlas works them out from the rows. A **SNAT** row translates traffic that comes in on its `network-interface` and leaves through the interface whose network holds `translation-ip`. A **DNAT** row forwards only what comes in through the interface whose network holds `nat-ip`; its `network-interface` is optional. **Hairpin NAT** below the rules lets clients inside reach a published server at its outside address too. If no interface, or more than one, holds that address, the row is not simulated and says so. `p-type` can be **TCP,UDP**: one row for both protocols. Choosing the `nat-type` fills the other host with **ANY** when it is empty.',
      'The editor opens over the whole window. Each row is one rule; the columns are the fields of the contract (`s-host`, `s-ip`, `d-port`, `action` … for the matrix; `nat-type`, `nat-ip`, `translation-ip` … for NAT). Every field is shown, in five groups under a coloured band (*Source*, *Destination*, *Protocol*, *Decision*, *Extras*; the NAT rules have their own). A field the rule may leave empty has a lighter heading and shows *optional* when it is empty; a required one that is empty is tinted. **Columns** opens a panel: a switch for each group, the group’s fields as small boxes, and the presets **All** and **Essentials** (the one in use is marked); the choice is remembered in this browser, not in the model. **Legend** (in the **⋯** menu) explains every field with an example value (the same as the workbook’s Legend sheet) and lists the keys; hover a column name for the same text. Values such as addresses, ports and ids are set in the monospace font.',
      'Every panel (Columns, Filter…, Export…, Import…, Review changes, Bulk edit… and the others) works the same way: it opens at the right of the table, one at a time, with its title and **Close** at the top and its actions (such as **Download**) at the bottom, always in sight; `Esc` or **Close** closes it and puts you back on the button that opened it. **Legend** takes the whole editor, and in a small window every panel does.',
      'Move with the arrow keys, `Home`/`End`, `Ctrl+Home`/`Ctrl+End` and `Page Up`/`Page Down`; press `Enter` or `F2` (or just start typing) to edit a cell, `Enter` to keep it and go down, `Tab` to keep it and go right, `Esc` to drop it. A field with a closed list (protocol, direction, action, priority, NAT type) has a **▾** at the right of every cell: one click opens the list with what each value means, typing narrows it, `Enter` picks. For ICMP the type list shows names (*8 (Echo request)*) and the code list only the codes of the chosen type; a field the protocol does not use (ports of ICMP, the ICMP fields of TCP) is greyed out. Hosts and interfaces offer suggestions, `Delete` or `Backspace` empties a cell (with rows selected, `Delete` deletes those rows: see below). Several cells can be pasted at once from a spreadsheet (first row = the column names, or the cells go from the active one); a cell is only ever text.',
      '**Search**, **Filter…** and a click on a column name change the *view*, never the order: the rows stand in the order the device evaluates them (the first row that decides wins), shown in the first column. Point at a row, or focus it, and four small buttons appear in the column at the right end of the table: insert above, insert below, duplicate, delete (also `Insert`, `Ctrl+D`, `Ctrl+Delete`). A right-click on a row, or `Shift+F10`, opens the same actions as a menu, with **Edit row…**. **Add rule** adds a row below the active one. **Move up/down** (`Alt+↑/↓`), **Move to…**, **Bulk edit…**, **Duplicate** and **Delete…** are in a bar that shows only while rows are selected (click a row’s number, `Shift` for a range, `Ctrl` to add); **Move to…** and **Bulk edit…** first say which rows they touch and how many, and show what will change. To delete several rows, select them (their numbers, `Shift+↑/↓` or `Ctrl+A` for all shown) and press `Delete`, choose **Delete…** in the bar, or right-click one of them. Every delete of rows asks first and names them (**Delete 3 rules?**); **Delete** takes them from the table at once, as one step of the editor’s **Undo**, and **Cancel** or `Esc` changes nothing. The count above the table reads *120 of 4,312 rules* while a search or a filter is on.',
      'A cell that is wrong is marked with ✖ (an error: Apply is off until it is fixed) or ⚠ (an empty field to fill in). The line under the table says the active row’s problem in words (*Row cm-2 · d-port: "99999" is no port*); **Next problem** (`F8`) beside it jumps to the next error. An empty cell is never taken as ANY. `Tab` moves from cell to cell as in a spreadsheet; `F6` (`Shift+F6` back) moves between the toolbar, the table, an open panel and the footer.',
      'Nothing is written to the model while you edit. **Review changes** lists what **Apply** will do; Apply is one undo step (`Ctrl+Z`), and **Cancel** (or `Esc`, once nothing else is open) leaves the model exactly as it was. During a simulation, or in a view-only link, the editor opens read-only.',
      '**Hosts…** opens the host list beside the table: one line per name, with its address, where it comes from (*List*: the model’s host list; *Rules*: only rules write it; *Model*: a device, interface or network, read only), its state and how many rules use it. The filters **All**, **Problems**, **New** and **Model objects** and the search narrow the lines. Click a name to show only its rules in the table (**Show all rules** clears that); **Edit**, **Delete** and the last row change the list. A host that rules name cannot be deleted. A new name or address updates the rules that use it, on every device; the line says which before you save.',
      'Host changes are part of the editor’s draft, like the rows: **Undo** takes them back, **Review changes** lists them under *Host list*, **Apply** writes rules and hosts together as one undo step (`Ctrl+Z`), and **Cancel** drops both. A name that rules write and that has exactly one valid address beside it is added to the model’s `hosts:` by **Apply** (*+2 hosts from the rules*); with no address, several or an invalid one the line reads *needs an address*, with a field or a choice, and nothing is written for it. Hosts from the rules alone are no edit: **Add to the draft now** makes them one.',
      'One address with two names is marked in the host cells, in the panel and by validation. In the panel choose the name and press **Use … everywhere** (the other names are replaced in every device’s rules), or **Keep both names**: the others are then written as `aliases:` of the chosen host, and the warning goes away.',
      '**Add from the model**, folded under the list, has one line per device (**Add all**) and, unfolded, one line per interface address with the name it would get (*device-interface*). A search opens only the devices that match; ticks are kept while you search or fold, and **Add … hosts** puts them in the draft. An address the list already has under another name reads *listed as …*.',
      'While you type in a host cell (**s-host**, **d-host**) or in an address cell, a list offers matching hosts with their addresses; `Down`/`Up` and `Enter` (or a click) fill both cells at once, `Esc` closes the list. A host cell shows a small *listed* badge when its spelling is the list’s; it is marked when the list writes the name in another case or gives the host another address (a **Fix** button sets it in one click). A name the list does not have can be added from the cell’s right-click menu (**Add to host list**); for a shared address the menu offers **Use … here** and **Choose a name for …**.',
      '**Export…** writes the rows (all, or the selected ones, marked as a selection) as an Excel workbook (`.xlsx`: the rows as a table with dropdowns from a `Defines` sheet, formula warnings and a `Legend` sheet) or as CSV (only the values). **Import…** reads such a file back, or an `.xlsm` workbook (its macros are ignored: only its cells are read), and shows its rows in the editor’s table: a new row is green with a **+**, a changed row is amber and each changed cell shows the file’s value with the old one struck through below (untick a cell to keep the old one), a rule the file does not have is striped red (*not in the file*), an unchanged row is plain and can be hidden with the **Show** filters. The review takes the whole editor while it is open; its **Note** column comes first and says why a row needs a choice, or that a new row is *possibly the same rule* as one the file lacks, with a list to update that rule instead. When the file has its rows in another order, **Use the row order of the file** (off unless you tick it) takes that order with the same step; the review says before which rules move and which pairs may then decide the same traffic differently (the first matching rule decides). A rule the file does not have stays right after the rule it follows now (at the top when none); a file of selected rows never reorders. Tick the rows to take, or use **Tick all** (new and changed), **Tick new**, **Tick changed** or **Tick deletions** (which asks again with the count and is never ticked by another button). Rows are matched by their id when the file has one (the **netatlas-id** column, or a column named **id**) and by their addresses, ports and protocol otherwise (a NAT rule without an original address by its hosts): a file without ids imports. **Take the ticked rows into the draft** makes the ticked changes as one draft step, **Discard the import** (or `Esc`) leaves the draft as it was; nothing is in the model before the editor’s **Apply** (one undo step (`Ctrl+Z`)), and nothing is imported while a row has an error.',
    ],
    notes: ['A row keeps its id (`cm-<n>`, `nat-<n>`) when it is moved; a duplicate gets a new one. The editor’s own Undo and Redo (`Ctrl+Z` / `Ctrl+Y`) act on the draft, not on the model.'],
    figures: [['ruleset-editor', 'The communication matrix of edge1 in edge-router.yaml in the ruleset editor: the search and filter bar, the rows with their ids and positions, and Apply.']],
  },
  {
    id: 'auto-connections',
    title: 'Automatic connections from settings and services',
    intro: 'The connections that device settings and services already imply are drawn for you in the **Logical** view: the syslog, NTP, AAA and SNMP trap servers a device names, the targets a monitoring server polls, an access point’s Wireless controller, a host’s DNS servers and a DHCP relay’s servers. They are worked out from the model and never written into the file.',
    steps: [
      'An automatic connection is a thin dashed line from the client to the server, marked **auto** (*syslog · auto*). Eight or more clients of one server are one bundle (*syslog · 24 senders · auto*). Point at a line to see where it comes from. The **Automatic connections** switch in **Filters** hides them; nothing moves.',
      'Click a line: its card shows the client, the server, the port and the setting it comes from. **Go to setting** opens that field. A line is not deleted by itself: change or remove the setting and the line follows. SNMP traps are drawn only; the simulation does not send them.',
      '**Keep as relation** writes an ordinary relation that you can label and describe; it no longer follows the setting. Select several lines (`Shift` or `Ctrl` and click) or a bundle for **Keep n as relations**, and **Edit → Keep all automatic connections…** keeps every one, after a preview. Each is one undo step (`Ctrl+Z`).',
      'A device’s **Connections** category lists what it asks and what asks it, drawn and automatic. A server address that no device has draws no line and reads *not in the model*: **+ Add server** adds a server with that address and the service on, in one undo step (it asks for the network when the model does not say which).',
      'In the communication matrix a mark at each row says whether its traffic is modelled: filled (a relation), dashed (an automatic connection), hollow (not modelled) and none (the row is no connection; point at it for why). A click on a hollow mark creates the relation, **Create relations for n rows** creates them all after a preview, and **Not modelled (n)** shows only those rows. With unapplied edits in the editor the relation waits for **Apply**, together with them.',
    ],
    notes: ['A drawn relation between the same two devices with the same protocol replaces the automatic line. A relation that the settings contradict is reported as a warning. draw.io and PDF exports put the lines on a layer of their own when the switch is on, and the design report lists them by device.'],
  },
  {
    id: 'device-settings',
    title: 'Configure devices: settings, profiles, roles and users',
    steps: [
      'Select a router, switch, firewall, VPN gateway, load balancer, Security gateway, IDS/IPS or access point and open its **Configuration** category in the **Edit** tab. A VPN gateway and a load balancer have the settings a firewall has; a Security gateway, an IDS/IPS and an access point have the management ones only. Its settings are in groups (System, Remote access, Users & authentication, Monitoring, Switching, Routing & IP security, Quality of service, Custom), all headers in view with what is on in each; **Search settings…** looks in every group. Only the settings that suit the device’s kind are listed. Each row says where its value comes from: **Set here** (the device itself), **Inherited** (named with the profile it comes from) or **Not stated**. Nothing is filled in for you: a setting you never state stays *not stated*, which is not the same as off.',
      'Servers, keys and SNMP users are rows: **+ NTP server** adds one, **×** removes it. What a server rarely needs is behind its **Options**, whose line says what is set (*TLS · port 6514*): for an NTP server its **Key**, **Prefer**, **Fast start** and **NTS**; for a syslog server its **Transport**, **Port**, **Severity** and, with TLS, its **Trusted CA** and **Certificate name**. **+ NTP key** adds a key with its number, algorithm and secret reference. An AAA server’s options are its **Port**, **Timeout**, **Interface** and **VRF**, a trap receiver’s its **Version** and **User**. An SNMPv3 user has its **Access** in sight and its **View** in the options: **+ SNMP view** adds the part of the SNMP tree it may see. Rare settings of a group, such as **Syslog facility** or **Password history**, are under **More…** at its end.',
      '**Routing & IP security → VRFs** lists the VRFs the device\'s interfaces and routes are in. A row\'s **Options** hold its route distinguisher and the route targets it imports and exports; an empty route distinguisher shows the one that is derived. Targets are never guessed: they decide which networks are joined.',
      'When a VRF imports a target that another VRF **of the same device** exports, it has that VRF\'s routes: Trace path, **On / off** and the simulation use them, and the trace names the VRF and the target. For answers, the other VRF needs the same the other way round. Between two devices NetAtlas carries no VPN routes: there the trace says that the way is not decided.',
      '**A VXLAN fabric** starts with a leaf\'s **VTEP source**: on a virtual interface of a Layer 3 switch, choose the loopback its tunnels leave from. From then on a network and a VRF have a **VNI** field, and an empty route distinguisher or target shows what follows from the VNI. A VLAN interface can be an **Anycast gateway**: the same address on every leaf. The MAC address they answer with is in **Routing & IP security → More…**.',
      '**An MLAG pair** is a relation with the protocol *mlag*. Its form has the **Domain ID**, and shows for each switch the peer link, the interface and address between the two, and the aggregates they share. These follow from the cables, aggregates and addresses; what does not follow says why.',
      '**Quality of service** sorts traffic into queues: turn it on, then add a **Traffic class** with its DSCP values and queue; **Options** say how the queue is served. **sFlow** is under **Monitoring**. None of this is simulated.',
      'Each service leaves by the **Management interface** and **Management VRF**. For one that doesn’t, open **Remote access → More… → Different source per service** and add a row with the service and its interface or VRF; an empty choice says what is used without it (*automatic: mgmt0*). An AAA server’s own options win over that row. To take SSH keys only, turn **SSH password login** off; the port is under **More…**. Once **Port access control** is on, **More…** has the number of clients, the time until they sign in again, and the VLANs after a refusal and without a server.',
      'A physical port’s card has its own **Configuration** card for the settings of one port (PortFast, BPDU guard, port security, storm control …). On an IDS/IPS and a Security gateway only the management interfaces have it: the other ports are inspected or domain ports. The order, weakest first: the device’s profiles, the device, the port’s profiles, the port. Each card has a list of **Profiles**: add a profile, move one with **↑** and **↓** (a later profile wins over an earlier one) or remove it with **×**.',
      '**Edit → Profiles…** (also **Profiles…** under the profile list of a device’s **Configuration** card) lists the model’s device profiles and port profiles, what each one sets and which devices or ports use it. **Add profile ▾** starts an empty one or copies a starter (Hardening, Campus access switch, Core router, User port, Uplink, AP port, Server port): a starter states no addresses, VLAN numbers, names or secrets, and is a starting point to review, not a claim of compliance. Each profile has **Edit settings**, **Apply…**, **Duplicate**, **Rename** and **Delete**. **Delete** names the devices and ports that lose the profile and asks first.',
      '**Apply…** on a profile lists the devices (or ports) it fits as tick boxes, and shows for each one what changes before anything is written. It adds the profile to the ones you tick; it never changes a value they state themselves.',
      '**Edit several ports…** also has **Port profile**: pick the ports, choose the profile, check the preview and press **Apply**. It appears once the model has port profiles.',
      '**Edit → Coverage…** shows every device against the categories of settings: how many of them it states (*3 of 12*) and a word for the result. Click a cell to list the settings that are still not stated. A last column names the **filter groups that filter nothing** (a group bound nowhere, or only to something that does not exist).',
      '**Edit → Compare devices…** compares two devices’ effective settings side by side, each value with the profile or card it comes from. Only the differences are shown at first; tick the box to show the equal ones too. A setting that does not suit one of the two devices is marked *not applicable*, never as a difference.',
      '**Edit → Roles and users…** opens the **Roles & users** sheet: a matrix of the built-in roles against the twelve permissions, **custom roles** (a base role plus the permissions you add or take away) and the **Users** table of a device or of a device profile. A user has a name, a role and a way to sign in: a password, SSH keys only, or the AAA server. The password is only ever a *reference* to a store (`vault:…` and the like): one typed in is refused with a message and never kept, in the model or in any export. **It holds** says what the reference stands for: the plain password, a finished hash, or the text the device’s own configuration shows. **+ SSH key** adds a key: a public key is no secret, so paste the line of the `.pub` file, or write a reference; a private key is refused. The full name is behind **Options**. **Save** writes the row in one step.',
      'In a router’s, firewall’s or switch’s **ACL / firewall policy** category, each **filter group** has a **Kind**: for a switch *global*, *vlan*, *port* or *control-plane*; for a router or firewall *forward*, *input* or *output*. A *control-plane*, *input* or *output* group (traffic to or from the device itself) must state its **Default action**. Write each **binding** as free text: a port, a zone or a VLAN number. The suggestions list what the device has; a name that exists is marked, and any other text keeps a note, not an error (the model may name something that is added later). **Dir** is *in*, *out* or *both*; *input* and *output* groups have only one direction and do not offer it.',
      'Choosing a row’s **filter-group** fills an empty `ingress` from the group’s single inbound binding and an empty `egress` from its single outbound one (never several bindings, never a *global*, *vlan*, *port*, *input* or *output* group). On a device with one filter group, **Add rule** starts the row in it. A row whose `ingress` or `egress` can never occur under its group’s bindings is reported.',
    ],
    notes: [
      'Every change on these cards and sheets is one undo step (`Ctrl+Z`). A sheet redraws after its own actions: reopen it after an Undo done elsewhere.',
      'Settings are *configuration only* unless the manual says that the path trace or the simulation acts on them: they are written to a device-configuration export and checked, not simulated. Each tab of the card says so once; the few settings the simulation uses are marked *simulated*.',
      'Trace path and the simulation answer **SSH**, **Telnet**, **HTTP**, **HTTPS** and **SNMP** as the settings say: on or off, on the SSH port, in the management VRF, and only from the **Allowed management networks** (SNMP: **SNMP allowed networks**). A service that is not stated is neither open nor closed: Trace path says *not stated*, and **What to do** opens the setting. No login is checked.',
      '**Export → Device configuration (YAML)…** (or **Export device configuration…** in a device’s right-click menu) saves the selected device’s configuration as a YAML file of its own. A dialog first lists what blocks it and what the file leaves out.',
      'A setting per VLAN range (**Bridge priority per VLAN**) is shown, not edited, in the card; the model’s file holds it.',
    ],
    figures: [
      ['config-card', 'The Configuration card of edge1 in edge-router.yaml: its profiles in order, the search box, the groups, and each setting marked Set here or Not stated (Inherited, with the profile’s name, where a profile fills it).'],
      ['profiles-window', 'The Profiles sheet of edge-router.yaml: each profile with what it sets, who uses it, and Edit settings, Apply…, Duplicate, Rename and Delete.'],
    ],
  },
  {
    id: 'switches',
    title: 'Make a switch Layer 2, Layer 3 or unmanaged',
    steps: [
      'Select a switch. In **Identity**, **Switch** says what it is: **Layer 2 (managed)**, **Layer 3 (managed)** or **Unmanaged**. A new switch is a **Layer 2 switch**: it forwards frames, may have one management interface with an address and static routes (for example a default gateway for management), and runs no routing protocols.',
      'A Layer 2 switch has **Management** in place of Routing: its default gateway is a static route. No routing protocol is offered, nothing of Layer 3 is suggested, and a relation that needs Layer 3 does not offer the switch as an endpoint (it says why).',
      'Choose **Layer 3** to make it a **Layer 3 switch**: protocols, a router ID, addresses on several VLAN interfaces (it routes between them), VRRP or HSRP groups, DHCP relays, tunnels and VRFs.',
      'Choose **Unmanaged** for a simple switch without any configuration: it forwards every frame as it came, spanning-tree frames too, and has no VLANs, addresses, services or configuration to export. The checks report a loop of unmanaged switches that no spanning tree blocks, and what such a switch undoes behind a port (several VLANs on it, port authentication, port security).',
      'Choose Layer 2 or Unmanaged on a switch that has more: NetAtlas lists what is removed (and the relations that need routing, which stay and are reported) and asks first. It is one step you can undo.',
    ],
    notes: ['The diagram marks every managed switch with **L2** or **L3** on its icon (a Layer 3 switch also has its own icon), in both views and in exports; the line under an unmanaged switch’s name says what it is; the legend explains it, and the object list shows it beside the name.'],
  },
  {
    id: 'helpers',
    title: 'Fill in fields faster',
    steps: [
      'Under many fields of the Edit tab, small buttons offer values that fit: for an MTU *1500* or *9000 (jumbo)*, for a tunnel the MTU its underlay leaves room for; for a VLAN the next free ID; for a router ID the device’s loopbacks.',
      'Press one (or Tab to it and press Enter) to write that value. It is one step you can undo, and it is checked like anything you type.',
      'A MAC field has **Generate**: a random, locally administered address no other interface has, written like the model’s other MAC addresses.',
      'A VRF field lists the VRFs in use as you type: ↑ / ↓ to choose, Enter to take it, Esc to close. A name that differs only in upper and lower case from one in use is flagged.',
    ],
    notes: ['Nothing is filled in by itself: a helper only acts when you press it.'],
    figures: [['helpers', 'A tunnel interface: the MTU suggestions, among them its underlay’s MTU less the GRE and IPsec overhead, and Generate under the MAC field.']],
  },
  {
    id: 'windows',
    title: 'Work in the Analyze workspace',
    steps: [
      'Choose **Analyze → Open Analyze** (`Shift+A`). One view opens, in place of the Objects list and the Inspector, with no overview page and no list of options: **On / off** on the left, **What breaks** and **Weak spots** on the right, **Addressing** at the bottom (one line until you open it), and the diagram in the middle. Nothing has to be set up first. When the model has errors, the banner says that results may be incomplete; click it to list them in **Problems**.',
      '**On / off** lists every device, every cable and every interconnect (a power line, a signal line, a data line or bus) with a switch, and at the top the model’s failure domains (a rack, a room, shared power): one switch turns all of a domain off. Turn something off and the view answers at once. You can also click a device or a line in the diagram, or select it and press `Space`, or right-click it and choose **Turn off**; several things can be off together. A bar says how many are off and that this is a **what-if only: the model is not changed**; **Turn all back on** (`Shift+Space`) puts everything back. `Ctrl+Z` takes the last switch back and `Ctrl+Y` repeats it: they are steps of this view, never of the model, and nothing is saved. Search narrows the list; the chips show All, Domains, Devices, Cables, Non-IP (the interconnects) or only what is **Off**.',
      '**What breaks** counts the **paths** — ordered pairs of addressed devices that reach each other, the answer included — that are **Lost**, **Rerouted** (they work another way) and **Kept**, with one sentence that names the devices that are lost. A device whose modeled power lines all lose their supply goes off too; one with a second supply stays on. Below the sentence, one line for each kind of service that is lost (name resolution for three devices, for example), and one for each technology whose data or signal no longer arrives because a line, a bus or a device that passes it on is off, with the devices that miss it and from whom. The diagram draws what is off dashed in red, a device that is lost besides outlined in red, and the new way of the rerouted paths in the accent colour. It is the static what-if of the model: it counts paths, not time.',
      '**How long until it notices**, below it, measures the time in the protocol simulation of the model (its own timers): the network settles, what is off goes off at once, and the simulation runs until it is quiet again (at most 5 minutes of simulated time). Each mechanism that reacted is a row — a port down, an OSPF or BGP session down, BFD, a LACP member out, a VRRP takeover, a static route withdrawn — with bars on a log scale: **detected** after, then **switched over** (the router’s routes recomputed), and the configured bound beside the measured time (an OSPF adjacency is noticed after up to its dead interval, depending on when the last hello arrived: plan with the bound). A static route whose next hop is silent behind a switch says **never**: the router keeps it and the traffic is lost until someone fixes it. **Paths** says when the lost and rerouted paths worked again; a path the simulation could not probe (a firewall drops the ping) is **not measured**, never guessed. Tips name what would help: BFD where a slow timer had to run out, tracking the next hop where a static route never notices. The measurement runs in the background and a new switch starts it again.',
      '**Weak spots** lists the devices, cables, LAGs and interconnects whose loss alone cuts something off, takes power, data or a signal from a device, brings relations down, ends paths between others (the only router between two VLANs) or takes the last provider of a service away (the only name server), most impact first, each with what it takes down in a few words. A failure domain counts as one loss: two name servers in one rack are a weak spot when the rack is a domain. The paths and services are counted while you look. **Turn off** on one flips its switch, so **What breaks** answers at once; **Turn on** puts it back. When there is none, the section says so; when nothing works even with everything on (no cables, no addresses, no routes), it says that instead.',
      '**Addressing** lists the networks of every VRF with their conflicts and overlaps: see *See the addressing*. **Analyze → Weak spots** and **Analyze → Addressing** (`I`) jump to their parts of the view.',
      '`F6` / `Shift+F6` move the keyboard between the left panel, the diagram, the right panel and the bottom panel. `Esc` in a panel’s field never leaves the workspace; in the diagram it takes away the ring you have moved first, ends a path or a focus next, then leaves Analyze. Entering or leaving changes nothing in the model.',
    ],
    notes: [
      'From a running simulation, Analyze pauses it and keeps it: Addressing reads a frozen snapshot of it, never the live state (the on / off answer always reads the configured model). **Exit Analyze** returns to the simulation and resumes it. From Experiments, a running experiment goes on.',
      'Loading another model starts with everything on again. An edit of the same model keeps what is off, and the answer follows the edit.',
      'In a window under about 700 px high, the workspace banner is a small badge in the toolbar with the workspace’s name and **Exit**.',
      'In a window 1000 px wide or less, or 560 px high or less (also a strongly zoomed one), Analyze shows one pane at a time — **On / off**, **Diagram**, **What breaks**, **Addressing** — under tabs (`←` `→` `Home` `End` move between them); a command that works in another pane, such as Weak spots or Addressing, shows it first. The page never scrolls sideways.',
      'The path trace has the same three panels (**Question**, **Results**, **Evidence**): open it with `T`, **Analyze → Trace path…**, or **Trace path to…** in a device’s right-click menu. **← Analyze** returns to the one view. The consistency findings are in the **Problems** tab.',
    ],
    figures: [
      ['spof', 'Analyze for the enterprise WAN with the firewall off: the switches on the left, what breaks and the weak spots on the right, the addressing at the bottom.'],
      ['failover', 'How long until it notices, for the campus with the cable between core and distribution off: the ports notice at once, the access points’ static default routes never do, and the tip says why.'],
    ],
  },
  {
    id: 'results',
    title: 'Read a path trace result',
    steps: [
      'A verdict is a mark and words (never colour alone): **✓ Satisfied** or **Reachable within scope** (the model establishes it), **✕ Violated** or **Blocked** (something modeled prevents it), **◐ Partially** (equal-cost paths end differently), **↗ Beyond modeled scope**, **? Indeterminate** (information is missing, such as an address only DHCP assigns at runtime) and **– Unsupported**. Only the first is a positive conclusion, and only within the model.',
      'The **context** says what the result shown was computed on — the **Configured model** or a **Frozen simulation snapshot at t = …**, with a **Recorded runtime exchange** on top when there is one —, its **scope** and when it was computed. While a simulation runs, **Next computation** chooses what the next question reads; the result on screen keeps its own context until you ask again.',
      'What limits a result is said where it is: a question changed after it (✎: the answer is to the question before), **Outdated** after an edit (**Refresh**) and **Evidence-limited** (records no longer kept). A display filter never changes the scope.',
      '**Assumptions and limits** under each result says what the analysis assumes and leaves out. Copies and saved texts carry the context, the version and the assumptions.',
    ],
    notes: ['A snapshot freezes the simulation’s state at that moment: its DHCP leases, SLAAC and DHCPv6 addresses, what is up and what was learned.'],
  },
  {
    id: 'saved-views',
    title: 'Save and open a view',
    steps: [
      'Choose **Find → Saved views…**. The window says what is on screen (the diagram, a focus, the filters, the zoom).',
      'Type a name and press **Save current view** (or `Enter`): the view is written to the model (one undo step), with the diagram, the focus, the devices and device types shown, the protocols drawn, the display options and the zoom.',
      '**Open** shows a saved view again. It changes what is drawn only: the model, the analyses and a running simulation are not touched. **Delete** removes it (Ctrl+Z brings it back).',
    ],
    notes: [
      'To find your way by context: **Find → Applications, VLANs and VRFs…** lists every application, VLAN and VRF of the model; **Focus** shows the devices each involves (as configured), **Exit focus** (`Esc`) the complete diagram again. A VRF’s focus is its devices with an interface in it and their neighbours on those interfaces.',
      'Many ports at once: select a device and choose **Edit several ports…** at its physical interfaces or in the command palette. The window shows every port and aggregate as a tile (its access VLAN, **T** for a trunk, **R** for routed, dashed with no cable). Under each tile **On** or **Off** says whether the port is enabled (`admin_state`; not stated counts as on), and one click changes it at once, one undo step per click. Choose ports: click to toggle, `Shift`+click or drag for a run, arrow keys and `Space`; or filter them and use **All**, **Trunks**, **Access in VLAN…** or **Without a cable**. The chosen ports are marked in the diagram. Then choose what they get: **Access VLAN** (one, untagged), **Set VLAN list** (replaces the whole list, with an optional native VLAN), **Add VLANs** or **Remove VLANs** (these VLANs only; each port keeps its others) or **Port profile** (when the model has port profiles). Tick the VLANs or type IDs and ranges such as `1-100`; they need no network in the model. An access port that gets another VLAN becomes a trunk with its old VLAN as native; a trunk left with one VLAN becomes an access port. A device that switches no VLANs offers **Port profile** only. The **preview** groups the changes (*3 ports: access 10 → access 20*) and gives one line for each reason ports are left alone; while **Apply** is unavailable, it says what is missing or wrong. Nothing of this changes before **Apply**, and the window stays open for the next change; **Undo** or `Ctrl+Z` undoes every port at once.',
      'A large model: select a group (or a device in it) and choose **Collapse in diagram** in the Inspector, or **Collapse group** in the command palette. The group is drawn as one box that says how many devices and cables it holds; every cable and relation that leaves the group ends on the box. Selecting the box selects the group; **Expand** draws its devices again. Collapsing is display state, like a filter: a saved view keeps it.',
      'The format is in docs/FORMAT.md (views). A view whose device or focus target is gone opens without it.',
    ],
    figures: [['views', 'Find → Saved views…: the private house’s two views, and a name to save the one on screen.']],
  },
  {
    id: 'model-compare',
    title: 'Compare with another model',
    intro: 'Find out what differs between the open model and another NetAtlas file: what was edited, and what that does. The other file is only read, from your computer; the open model stays as it is.',
    steps: [
      'Choose **File → Compare with model…** and pick the file. It opens in a window beside the diagram. Read it as from the open model to the file: **added** is only in the file, **removed** only in the open model.',
      '**Model differences** lists devices, interfaces, cables, networks, rules, settings and the other objects that were added, removed, changed or **moved**. Objects are matched by their id, so formatting, comments and key order make no difference. A rename shows as removed and added, marked *probably renamed* only when nothing but the id differs. Layout and saved views are folded under **Layout and views**.',
      '**Functional differences** runs the same analyses on both: the services each device depends on (reachable or not, with the reason), the weak spots that appear or disappear with what the loss of each takes down (counted while you read the rest), each device’s configuration as **Export device configuration…** would write it, and the findings that are new or resolved. A device whose export is blocked in both files is **not comparable**, never *unchanged*. A removed cable can leave a service still reachable with its way no longer drawn: the window says so beside the cable.',
      'Click a name to select the object in the diagram; an object the open model does not have is listed only. After an edit the window reads **Outdated**: **Compare again** uses the same file content. Opening another model or entering a workspace closes the window.',
      '**Save comparison…** writes everything the window lists as one HTML page or a CSV file. Passwords, keys and secret references are never shown, only that they changed.',
    ],
    notes: ['A file with a YAML syntax error, or one that is no model, is not compared. A file with validation errors is compared and its errors are listed first; its consistency checks did not run, so their findings are not compared. Routing tables and the reachability of every relation are not compared.'],
  },
  {
    id: 'experiments',
    title: 'Build and run an experiment',
    steps: [
      'An experiment is a repeatable, explicitly configured sequence of actions and observations applied to a defined architecture and starting state — not an automatic test of everything. Choose **Simulate → Experiments…**: the **Experiments** workspace opens in place of the Objects list and the Inspector. Nothing runs until you press **Run**; opening, saving or editing an experiment never starts one.',
      'On the **left**: the experiments (each with its duration, start and number of steps; **New experiment** adds one), and the selected one’s **name**, **duration**, **start** and **scope**. A duration is a number and its unit side by side (**sec**, **min**, **hours**); another unit converts the number and keeps the duration (60 sec → 1 min), and only a number you enter is written. **Start**: a **Freshly booted network**, one **Settled first** for a while, or **Cold start — boot all devices**: every device with a power lifecycle is off when the run starts and boots as it normally does (its boot time; a VM after its host); boot time is experiment time. **Scope**: the entire model, **Targets and their dependencies** (what the steps name, with their DHCP and DNS providers and the network they need), a group, a VLAN, a failure domain or a device’s dependency slice. Then the sequence: **Actions** and **Observations** as readable entries, each marked **✓** configured or **⚠** with what is missing.',
      'On the **right**: the selected step. What it does or observes; **When**: after the start, or after an earlier action is *submitted* (a time never promises that a prerequisite has happened); its **target** and fields, each said when required and missing. An action that lasts — a failure, a shut interface, a power-off, flapping, a stream, an application — has **For**: it is undone after that long; an instantaneous one (a join, a send) has none. An observation states what it **expects** and its **Window**, with what each verdict means and what it reads in the simulation.',
      'What an observation can read: a delivery (a send’s, an application’s, a receiver’s multicast datagrams with **At least**, an MQTT subscriber’s publications on a **Topic**), a device’s state (operational, booting, on, off), an interface or a cable, an **address acquired** (DHCPv4, SLAAC or DHCPv6), a **neighbor resolved** (ARP or neighbor table), a **route available**, a **protocol session established** (OSPF, BGP …, with a peer), a router’s multicast membership, a **timing state** (PTP or NTP synchronized: a protocol state, not an accuracy), or a communication. A state is satisfied as soon as it holds in its window — *already so* when the window opened, or *reached at* the moment the result names; traffic is counted until the window ends (what was sent is not what arrived).',
      'At the **bottom**: before a run, a short summary (start, duration, actions, observations, scope), what is still missing, and what it will do in order. **Run** plays it in the diagram with the simulation’s own dots, labels and packet inspector — only the experiment’s traffic is shown: its actions’ messages and what they need on the way (a host’s DHCP, its address resolution, router discovery, a receiver’s IGMP, the protocol it observes); the rest of the network runs, hidden. The device states show **Powered off → Booting → Operational**, the action in progress is outlined, and short lines say what the run waits for (*Booting: tv (up at t = 30 s)*, *Waiting for an address*, *Resolving neighbor*, *Waiting for receiver delivery*). **Pause**, the speed and **Skip to result** (the rest at once, the same result); **Stop**, **Reset results**, **Compare with the previous run**, **Copy result**.',
      'After a run: each action **submitted**, **waiting** (its device was still coming up: booting, or a guest waiting for its host — not its links: a message sent before a cable has come up finds no route, as on a real device), **timed out**, **undone** or **refused** (with why) at its time; each observation’s verdict — **Satisfied**, **Violated**, **Indeterminate**, **Unsupported** — with what was found, when, and what it read; the events and the comparison. In the path trace, **Use in experiment…** adds an experiment that sends the traced communication and observes its delivery.',
    ],
    figures: [['experiments', 'A cold start of the private house playing in the Experiments workspace: the sequence and its start on the left, only the experiment’s traffic in the diagram, the progress, what it waits for and the verdicts so far at the bottom.']],
    notes: ['Experiments run on the shared simulation engine, on scenario time only, from their defined start: every step is an event of the simulation’s clock, so a run gives the same result played, skipped or run again. Hidden traffic still runs and never holds the run or its display back. A narrower scope runs fewer devices: what it leaves out (load on a shared link, other hosts) is not modeled, and the run says how many devices it ran. Finishing the sequence proves nothing — only observations do. Not measured: convergence time, throughput, synchronization accuracy. The format is in docs/FORMAT.md (experiments).'],
  },
  {
    id: 'simulate',
    title: 'Start a protocol simulation',
    steps: [
      'Choose **Simulate → Start simulation…**. The dialog has one line each for the protocols, the senders and the Layer 1–4 parameters, which says what is set (*17 of 17*, *all 15*, *defaults*); `Enter` starts with that. Open **Protocol traffic shown** for the protocols the model uses, all ticked, grouped by layer (*Layer 2*, *Routing*, *Tunnels and overlays*, *Multicast*, *Services*, *Traffic* …), each with how many devices or relations use it; a group says how many of its protocols are ticked (*Routing (3 of 4)*). **Select all** and **Clear** work for the whole list and for each group.',
      'First, the **Execution scope**: what runs. **Entire model** is the default; the other choices are those that apply now: **Selected communication** (the path trace’s result on screen: its evaluated paths, every alternative and the way back), **Dependency slice** (the selected device and the providers of its dependencies), **Site or group** (the selected group), **VLAN** (of the selected VLAN interface or access port) and each **Failure domain**. A scope says how many devices it runs; what was added for it to run faithfully (the routing domain its routes come from, the switches between, its DHCP and DNS servers, a gateway group’s members) and its boundary are behind an expansion. The scope is what runs, not what is drawn (the filters) or what an analysis evaluates.',
      'Then **Senders**, open: which devices you want to watch (see *Choose the senders*). With devices selected in the diagram, they are chosen; otherwise every device.',
      'Below, the **Layer 1–4 parameters**, one collapsed section per layer (*Layer 2 – Data link (8)*): open one to change a value (its default and source are under it; a changed value is marked *modified*, and the collapsed section says so: *Layer 3 – Network (8) · 2 modified*; **Reset** puts it back). Usually the protocols and the senders are all you choose.',
      'Press **Start** (or `Enter`); `Esc` cancels. The protocols and the values are remembered for the next start in this browser session.',
      'The network starts like a freshly booted one: every table empty, every adjacency down, the interfaces coming up. Its messages appear as dots with labels such as *ARP Request (broadcast): who has 10.0.0.2?*, *OSPF Hello*, *TCP [S] → 10.1.1.10:443* or *ICMP Net Unreachable from 10.0.0.1*. A dot’s shape says how it is addressed: a circle unicast, a square broadcast, a diamond multicast.',
      '**Exit simulation** (in the simulation panel, the banner, the Simulate menu or the command palette) ends it at once; in the diagram, `Esc` first pauses it and a second `Esc` exits: the clock, the tables and the log are not kept. The Objects list and the Inspector are back with your tab and selection, and the Edit tab can be used again right away. Nothing in the model changes.',
    ],
    notes: [
      'A TCP segment’s label gives the flags of its header in brackets, by their letters and always in this order: **S** SYN, **F** FIN, **R** RST, **P** PSH, **A** ACK, **U** URG, **E** ECE, **C** CWR. So a fresh connection shows *TCP [S]*, *TCP [S,A]*, *TCP [A]* — three packets — then data such as *TCP [P,A] · 120 B*, its close *TCP [F,A]*, a reset *TCP [R]* or *TCP [R,A]*; *[]* is a segment with no flag at all. A protocol that runs over TCP keeps its name and adds the flags: *BGP OPEN [P,A]*, *MQTT PUBLISH [P,A]*, and *BGP TCP [S,A]* for its connection’s own segments; *(retransmission)* marks a segment sent again. The packet inspector lists the same flags with their names.',
      'A value configured on a cable or a relation in the model comes first, and so does a setting of a device’s or port’s **Configuration** that the simulation uses; then the object’s own Simulation value (a VLAN’s, a relation’s, a DHCP scope’s or a DNS zone’s), then the device’s, then the simulation’s value, then the default; every value says which it is.',
      'In a scoped simulation, a device outside the scope is not run at all: its status says **Not run**, nothing answers from it, and traffic sent towards it is logged as leaving the execution scope. The panel says how many devices run and how many do not; when the simulation can’t keep up with its rate, it says so and suggests a smaller scope.',
      'This is a teaching and design-review simulation of protocol behaviour, not an exact protocol implementation: no vendor differences beyond the parameters.',
      'Everything happens inside NetAtlas: simulated packets travel only through the model on screen. Nothing is sent to a real network, and the page makes no network connections.',
    ],
    figures: [['sim-scope', 'The execution scope in Start simulation: Building A of the campus runs 11 of 12 devices, its DHCP and DNS servers and the switches between included; the cable to the controller is its boundary.'], ['sim-start', 'Start simulation…: the execution scope, then the protocols, the senders and the parameters, one line each that says what is set.'], ['tcp-syn', 'A TCP test from pc to srv, physical view: the first segment, *Test · TCP [S] → 10.0.2.10:443*.'], ['tcp-synack', 'Its answer on the way back from srv: *TCP [S,A]*.'], ['tcp-ack', 'pc’s request right behind its ACK: *TCP [P,A] · 120 B*.'], ['tcp-logical', 'The logical view: a BGP session’s own handshake along its eBGP relation, *BGP TCP [S,A]*.']],
  },
  {
    id: 'sim-layout',
    title: 'Work in the simulation layout',
    steps: [
      'While a simulation runs, the window has three parts around the diagram. On the left, **Simulation setup**: the **Protocol traffic shown** (as in the dialog; a change never restarts anything, the simulation keeps running every protocol), the **Senders** (collapsed; its heading sums them up), the **Layer 1–4 parameters** (a change applies at once and is written to the event log), and the **Table timers** scale.',
      'On the right, **Actions**: **Network events**, six actions each with its own form: **Send network packets**, **Join multicast group**, **Leave multicast group**, **Start multicast stream**, **Interface actions** and **Start application** (each chooses its device and interface itself; nothing needs to be selected first); a model with interconnects adds **Send illustrative data** and **Non-IP failures**. The two buttons beside the **Network events** heading, **Expand all** and **Collapse all**, open or close all of these forms at once (not Active events, not a form’s **More options**); hiding a form keeps what you typed and stops nothing; a button that would change nothing is disabled. Below them **Active events**, everything they started with its state and result, and the other changes in effect (a failed cable, a device powered off); then the selected device’s **Simulation** settings. A click in the diagram opens a menu for that object: **Fail link**, **Power off**, its tables, its broadcast domain, and the Network events it can take part in (**Send network packets…**, **Join multicast group…**, **Start multicast stream…**, **Start application…**) with that device filled in.',
      'Under them, the **simulation panel**, by default its header and exactly three rows of the status and three of the log (also its lowest; measured, so it fits the theme and zoom): **Play / Pause**, **Step**, the state (*Playing*, *Paused*, *Paused: inspecting packet*), the **Speed**, the **Pacing**, **Skip idle time**, the simulated time and **Exit simulation**; on the left the **Status** of the protocols’ sessions, or a table of the selected device; on the right the **Event log**, filtered by text, layer, cast and protocol, and **Show all senders**. While you point at the log or use it, new events wait, so that a row doesn’t move under your click. Drag the line above the panel to change its height (or focus it and use `↑` `↓`, `Enter` for the default; double-click it for the default); it is remembered.',
      '`F6` moves the keyboard between the setup, the diagram, the actions and the simulation panel (`Shift+F6` back).',
      'A screen reader announces *Playing*, *Paused* and the end of the simulation, not the running clock; read the time in the simulation panel.',
      'After **Exit simulation** the Objects list and the Inspector are back, with the tab and the selection you had; the diagram keeps its zoom and position.',
    ],
    notes: ['In a window narrower than 1100 px the side panels are narrower. Below 860 px **Setup** and **Actions** are tabs above the simulation panel; in a window that is also not tall, **Diagram**, **Setup** and **Actions** take turns there. The page never scrolls.'],
    figures: [['simulation', 'The simulation layout for the example enterprise-campus.yaml: Simulation setup on the left, core1’s actions on the right, the simulation panel under the diagram with core1’s ARP table and the event log.']],
  },
  {
    id: 'sim-pacing',
    title: 'Follow the messages: pacing and speed',
    steps: [
      'Every message travels its whole way: in the **Physical** view hop by hop along every cable and through the switches, in the **Logical** view along the whole relation (inside its tunnel). It fades in at its sender, its label stays with it, and it ends with a pulse at the receiver; the devices sending and receiving are marked for that moment. A lost message stops where it was lost and shows ✕ for about 1.5 seconds.',
      '**Pacing: Readable** (the default) gives each hop 3 to 5 seconds on screen at 1×, from its modelled traversal time on a scale of the model’s own cables: the quickest cable takes 3 seconds, a slower link, a larger frame or a relation over a longer underlay longer, never more than 5. A line drawn in two halves (to a network, a hub or a bus and on) takes the time of one line. A hop without any modelled time takes 4 seconds. These seconds are presentation only: the *modelled network time* (latency and serialization, shown in the log and the packet inspector) is unchanged and is never seconds of screen time. **Proportional to latency** shows each hop for its real time times a scale (*1 ms = 1 s*), and there a dot never moves faster than 70 pixels a second at 100 % zoom, so a long cable takes longer. The **Speed** (0.1× to 4×; 1× is the default) applies on top: 2× halves the screen time, 0.5× doubles it; a pause holds every dot where it is. The panel shows the pacing in use, e.g. *Readable · 3–5 s/hop · 1×*.',
      '**The diagram first.** In Readable and Proportional pacing a delivery you see waits for its dot: the switch learns, the server answers, the next hop starts only once the dot has reached that device on screen, and then at the delivery’s own simulated time. So a packet that waited for ARP leaves when the ARP reply has visibly arrived, a SYN-ACK after the SYN, a switch’s member port after the report. Meanwhile everything already on its way keeps moving, so independent exchanges are on screen together, and the pacing text says what it waits for (*waiting for packet arrival (establishing TCP)*). Readable playback waits for displayed deliveries; network delays, protocol timers, application intervals and retries still use simulated time, so what happens never changes with the pacing, the speed or what you show.',
      '**One of each, then the steady state.** The scenario’s messages are shown in detail one of each kind (an ARP request, a DHCP Discover, a TCP handshake, a Hello); the same kind again is cable activity (a lit cable with *protocol ×n*) and nothing waits for it, until your next change makes the scenario news again (a Network event, a failure or restore, a power change, a shut or no shut). Only what the diagram draws holds the simulation: a dot filtered out, inside a collapsed group or switched off by IP / Non-IP waits for nothing. Your own Network events, their prerequisites and the message you follow are always shown in detail. A stream is a flow on every cable of its tree, with one datagram after each join or leave shown hop by hop. **Real time** pacing is the overview: it waits for nothing. With **Skip idle time** on (the default), when nothing is on screen the clock jumps to the next message that will be shown (*⏩ 9.8 s skipped*). The time shown is always the real simulated time.',
      'Click a dot (or a message in the event log): the **packet inspector** opens and the simulation pauses (*Paused: inspecting packet*). It plays again by itself when you close the inspector (**×**, `Esc`), or it is gone from the window — not when you click or tab elsewhere, or another window covers it for a while (**Play** resumes at once). If you paused it yourself, it stays paused; the state’s tooltip says who paused it and what ends it. **Follow message** keeps that message and its replies (an ARP request and its reply, a ping and its echo, a TCP handshake) always drawn, plays on beside the open inspector and draws its trail; the others are drawn faint. **Stop following** in the panel ends it.',
      '**Step** moves to the next message event: a message arrives, or the next one starts at its sender. **Next exchange** moves on to the end of the exchange first on screen (an ARP request and its reply, a ping and its echo, a hello), or of the next one to start.',
      '**Your events in front.** While something you started under **Network events** runs (a send’s messages, a stream, a join until it is recorded, a leave until its cleanup settles, flapping), and until its last dots have arrived, its traffic is the foreground: everything it causes — its messages, their copies, the answers, the ARP it needs — is drawn normally, labelled and clickable. The scenario goes on underneath as the background: its dots keep moving, but **grey**, each kind with a short grey label (*IGMP Query*, *ARP*, *DHCP*, *UDP* — one per cable and kind, only where there is room), and the pointer goes through them and their labels (no outline, no inspector; the event log and the tables have them all). Several of your actions at once are all in front. A finished event, the membership a join leaves behind, or a card kept in Active events mutes nothing. The panel says *· your events in front*. One network and one clock: what you do (a shut, a join) changes what the scenario does, and the reverse.',
      '**Streams.** A stream you start under **Network events** sends one datagram at once and then one every interval of **simulated time** (1 s: every simulated second), as the model’s own streams do: the pacing, the speed and how busy the page is change only how fast its datagrams are shown, never which ones exist or when they are sent in the scenario. Several streams run side by side, each on its own interval from its own start: two 1 s streams each send every simulated second, and starting or stopping one never changes another. In Readable pacing a simulated second takes longer than a real one while dots are on their way, so a stream’s datagrams follow one another more slowly on screen; **Real time** pacing shows them a real second apart (times the speed). Multicast data is shown as a **flow**: each copy is on its cable from the moment it is forwarded, on every cable of its way at once — so a join or a leave shows with the next datagram, not after the earlier ones have crawled along the whole way. Paused, nothing is sent (the simulated clock stands). A reply of a send is drawn after the message it answers has arrived on screen.',
      'The scenario is **bundled**: at most 6 of its exchanges are drawn as dots at once, each to its end — and a few more for protocols with nothing else on screen, so a burst of DHCP and ARP never hides an IGMP query or a Hello — the others as **cable activity** (a cable lit with a short count, *OSPF ×3 · ARP ×1*). An exchange whose next hop would show more than 15 s after it happened is cable activity too, so the dots stay close to what is happening. So many things at once stay followable, a few at a time.',
      '**Pacing: Real time (1 s = 1 s)** runs the simulated clock with the real one (times the speed): a 1 s interval of a send is a real second. Every hop shows briefly as a sign of its traffic, bundled as above, and idle time is never skipped. In every pacing, when the simulation has more work than a frame allows, it falls behind and says so (*· behind*), and goes on from there instead of catching up in a burst: the page stays responsive.',
    ],
    notes: [
      'The pacing, the speed and skipping only change how the simulation is shown: what happens, and in which order, is the same with every setting.',
      'Every hop gets the same time on screen from the very first one: the clock starts with the first frame drawn, a slow frame counts at most 0.1 s (the dots slow down for a moment instead of jumping), and a hidden tab stops it.',
      'A moving dot’s label is placed when the dot appears, where it touches nothing, and keeps that place beside its dot all the way: it moves with the dot and may pass over a name or another label for a moment instead of jumping away. At most 48 messages are drawn at once, and at most 6 of the scenario’s exchanges; the panel says how many more are shown as cable activity, and the event log lists every message.',
      'Every interval is simulated time — a send’s messages, flapping, a stream, an application’s repetitions: results such as round trips, timeouts and aging stay right and the same every time, whatever the pacing; in Real time pacing a simulated second takes a real second.',
      
      'With reduced motion set in your system, each message is a still arrow with its label, shown for the same paced time; **Step** moves one message at a time.',
    ],
  },
  {
    id: 'sim-senders',
    title: 'Choose the senders',
    steps: [
      'Every device of a network talks; to follow some of them, choose them as **Senders**: in **Start simulation…**, or in the **Simulation setup** (collapsed; its heading says who, e.g. *Senders (3 of 23): hq-rtr1, muc-rtr, client-1…*).',
      'Type in the filter box to find devices, or use **All**, **None**, **Selected in diagram**, **By type ▾** (only the devices of a type) and **By group / site ▾**. The list is grouped by **Type** or by **Group / site**; each group folds and says how many of its devices are chosen (*Routers (2 of 5)*).',
      'Only the senders’ messages, and the exchanges they start (ARP and NDP replies, a TCP handshake’s answers, ACKs and RSTs, ICMP errors, a protocol’s replies, the copies routers forward), are drawn and listed in the event log. The log says how many messages of other devices it leaves out; **Show all senders** lists them.',
      'The choice is what you see, never what runs: every protocol still runs on every device, so adjacencies and tables are exactly as without it (OSPF reaches Full even when one neighbour is not a sender), and every device generates what its own settings say — its optional test traffic (the Layer 4 parameter **Test traffic**) and its applications that start with the simulation.',
      'During the simulation, a device’s menu offers **Use as sender** or **Stop as sender**; a change applies at once and is written to the event log. While not every device is a sender, the senders have a small ▶ badge at their box’s corner.',
    ],
    notes: ['The choice is remembered for the next start in this browser session; it is never written to the model.'],
    figures: [['senders', 'Senders in the Start dialog: grouped by type, the routers chosen with By type ▾, with icons and the switches’ L2 / L3 badges.']],
  },
  {
    id: 'sim-device',
    title: 'Set simulation values where they belong',
    steps: [
      'Select a device, open the **Edit** tab and its last category, **Simulation & attributes**, then **Simulation** (it is collapsed; its name says how many values it has). It holds what belongs to the whole device: its boot time, the spanning-tree mode and bridge priority, how a firewall answers what it denies …',
      'Every simulation value of a device is there and holds for the whole device: ARP timers, IGMP, **Edge port**, **BPDU guard** and the LACP mode count for all its interfaces, never for one. Under it, each collapsed under its name, are the values of its services: a DHCP scope, a DNS zone, a Hypervisor and its virtual switches, a Container engine. A network with a VLAN (the snooping querier, fast leave) and a relation (a VRRP group’s advertisement interval, an IPsec tunnel’s lifetimes, a load balancer pool’s health checks) have their own **Simulation** section. Settings of one port (PortFast, root guard …) belong to its **Configuration**; where the simulation uses one, it wins over the device’s value.',
      'Each field shows the value in effect: its own, or *Inherited* with where it comes from. Type a value to override it (with its unit, e.g. *300* seconds or *50ms*); empty it, or press **Reset to inherited**, to inherit again. Only overrides are saved, in the `simulation:` block of the device, service, network or relation.',
      'During a simulation the model is locked, but this section stays editable: it is at the bottom of the **Actions** panel for the selected device. A change applies at once and appears in the event log; **Undo** takes it back.',
    ],
    figures: [['sim-device', 'core1’s Simulation section in the Actions panel during a simulation: its own ARP timeout and MAC aging, the other values inherited with their sources.']],
  },
  {
    id: 'sim-tables',
    title: 'Look at ARP and MAC tables',
    steps: [
      'During a simulation, click a device: its menu offers **Show ARP table**, for a switch **Show MAC table**, **Show connections**, for a firewall **Show sessions**, for a DHCP server **Show DHCP leases**, for a DNS server **Show DNS zone**, and for a host that resolved names **Show DNS cache**.',
      'The table shows on the **Status** side of the simulation panel; the buttons above it switch between the protocols’ status and the selected device’s tables.',
      'At the top: the timers in effect, each with where it comes from (*device*, *simulation* or *default* and its source). The rows show the address, the MAC (*(simulated)* when NetAtlas generated it), the interface, VLAN, type, state, age and when it expires.',
      'The ARP timeout is 4 hours by default: choose a faster **Table timers** scale in the setup to see entries age in a demonstration. It changes nothing in the model.',
    ],
    figures: [['arp-table', 'core1’s ARP table in the simulation panel: the timers (its own ARP timeout of 5 minutes), and entries with generated MAC addresses.']],
  },
  {
    id: 'sim-test',
    title: 'Send a test and inspect a packet',
    steps: [
      'During a simulation, open **Send network packets** under **Network events** in the **Actions** panel, or click a device and choose **Send network packets…** (it becomes the source). First choose the **Delivery**: **Unicast** (one destination), **Multicast** (a group), **Local broadcast** or **Directed broadcast**. Until then **From** and **To** are greyed; afterwards only what that type uses is shown.',
      '**From** lists every device. One that can’t send is greyed with a short reason: *Cannot send IP packets* (a Cloud, a TAP, a passive monitor), *No IP address* or *Powered off*. A device with several interfaces offers **Interface**, each as *name - address*: a DHCP client’s with its lease now, or *No DHCP lease*. For unicast there is also *Chosen by routing*. A device with one interface shows it as text.',
      '**Unicast:** **To** is a device, then its **Interface**: each of its addresses is an option, one of several must be chosen, and a single one is shown. *Address or host name…* lets you write one instead (a host name is resolved by DNS first). The address chosen is the target; routing, VLANs and policies still decide whether it gets there. **Multicast:** the **Group** (224.0.0.0/4 or ff00::/8). Its members receive it, as the group membership and multicast routing decide; nobody answers. **Local broadcast:** the **Scope**, *Limited* (255.255.255.255) or the interface’s *Subnet* broadcast. It stays in the source’s broadcast domain (its VLAN). **Directed broadcast:** the target **Subnet** (*10.1.2.0/24*, or its broadcast address), another subnet of the model. Routers send it on as a broadcast only where **Forward directed broadcasts** is on (off by default); elsewhere it is dropped and the result says where. IPv6 has no broadcast: use Multicast (*ff02::1* reaches every node of a link).',
      'The **Protocol**: unicast offers ICMP (ping), TCP and UDP; multicast UDP; a broadcast ICMP and UDP (TCP connects to one host). **Port** appears for TCP and UDP only, and is empty until you enter one. The count — **Echo requests** for ICMP, **Datagrams** for UDP, **Connections** for TCP — and **Interval** send a series: message *n* leaves at the start plus (*n* − 1) intervals of simulated time, whether or not the earlier ones were answered (at most 1000 messages, 0.01 s to 3600 s apart). One message is one ping, one UDP datagram or one TCP connection attempt (its handshake, request, answer and close). With **TCP: keep each connection open** (More options), each connection stays open after its handshake — with several, each is its own connection — until it is closed or reset; an idle one is probed after the TCP keepalive time. Replies, retransmissions, and the copies a switch or router makes of a broadcast or group, are not more messages. Until everything needed is filled in, **Send** is disabled and the line under it says what is missing. Changing the delivery type or protocol clears what no longer applies.',
      'A DHCP client needs its lease first: it asks for one when its link comes up. A test sent before that waits for the lease (the log says so) and goes from the leased address; if DHCP gets no answer, the test ends with *not sent: … has no DHCP lease* and the reason. Nothing is invented meanwhile.',
      'For TCP and UDP, **Source port** is optional, as in Trace path (1–65535). Left empty, the sender chooses one; a port given there decides rules by source port, and a check that names one is handed over with it. A series uses the same port for every message.',
      '**More options** has the data size, **Don’t fragment** and, for TCP, keeping the connection open. Press **Send** (or `Enter` in a text field). The first message goes at once, at the current simulated time, in parallel with everything else on screen: only what it really needs (ARP, a DNS answer, a DHCP lease) comes first. Paused, **Send** sends it at the current time and it moves when you press Play; **Send and play** does both. A series follows the simulated clock: paused, nothing more is sent, and the playback speed only changes how fast you watch it. It is listed with how many messages were sent, answered and failed, and the latest result; **Stop** ends it (messages already on their way finish).',
      'Its messages and their answers are always drawn, whatever the senders and protocols chosen and before other dots when many are on screen; their labels start with *Test ·*, the event log marks them **Test**, and they draw a trail. While the test is on its way it alone sets the pace (the other dots keep moving).',
      'The result shows under it, in the Status table and in the event log: *answered* (with the round trip), *connection refused* (a TCP RST from a closed port), an ICMP error that came back (*Net Unreachable*, *Port Unreachable*, *Administratively Prohibited* from a firewall, *Fragmentation Needed* …) or *timed out*; a timeout says where the last of its packets was dropped (a firewall’s policy, no route, a VLAN a port doesn’t carry). A missing prerequisite (*not sent: …*), a policy that drops it and an unreachable destination are each said as such; the source stays in **From** either way.',
      'Click a dot, or near it, or the message of a row in the event log (Enter on it from the keyboard): the **packet inspector**. A packet within about 12 pixels of the pointer, at any zoom, is outlined with a ring and the pointer becomes a hand; the nearest one opens. The inspector keeps that packet while the simulation moves on. It shows its frame layer by layer: the MAC addresses and what they are (broadcast, a multicast group’s MAC), the VLAN tag, the IP header (TTL, Don’t Fragment, protocol), the ports and TCP flags or the ICMP type with the quoted header, and what it carries; **Follow message** follows it and its replies.',
      '**Show connections** on a device lists its open ports and connections (LISTEN, ESTABLISHED, TIME_WAIT …); **Show sessions** on a firewall its session table with the rule that permitted each.',
    ],
    notes: [
      'Endpoints can send test traffic by themselves: turn on **Endpoint test traffic** under Layer 4 (or in an endpoint’s Simulation section). They ping their gateway and test the servers of their service relations every few seconds.',
      'Which ports a server listens on: its **Listening services**, else the ports of the relations it serves. A firewall decides by its policy’s rows, then by the default action: what that denies it drops or, with its **Deny action**, rejects. Without a policy its traffic is not evaluated: it passes, marked in the log (see *Edit the ACL and firewall rows and the NAT rules*).',
    ],
    figures: [['send-test', 'Network events: its actions; Send network packets open for a unicast series: the delivery type first, the source and its interface (name - address), the destination and its one interface shown, UDP with its port, ten messages a second apart.'], ['active-events', 'Active events, the newest on top: two multicast streams side by side, each a datagram every second of simulated time with its receivers and Stop stream; below them a series of ten pings in progress: its state, the messages sent of those requested, the outcome bar, Stop and its details.'], ['packet-inspector', 'The packet inspector for a TCP SYN on its way, with Follow message: the Ethernet header with its MAC addresses, the IPv4 header with TTL and Don’t Fragment, the TCP ports and flags.']],
  },
  {
    id: 'services',
    title: 'Run DHCP and DNS servers',
    steps: [
      'Select a router, a Layer 3 switch, a routed firewall, a server, a VM or a container and open the **Edit** tab. Its **Services** category has one line with a switch for each service it may run and doesn’t yet, **DHCP server** and **DNS server** among them (a server’s also **Hypervisor** and **Container engine**: see *Model hypervisors, VMs and containers*); more than six are folded into **More services**. Each service it runs is a card with its switch on, folded to a summary line (*DHCP server · 2 scopes*); a click opens it.',
      'Turn **DHCP server** on: it needs a scope, reported as an error until there is one. Press **+ Add scope** and fill in the **Network**, the **Address range**, the **Default gateway** and the **DNS servers**; the buttons under them suggest a free range, the network’s gateway and the model’s DNS servers. **Lease time** (1 day if empty), **Excluded addresses**, **Reservations** (a MAC address and its address) and **Domain name** are optional.',
      'Turn **DNS server** on and press **+ Add zone**: name it (*campus.example*). The model’s DNS names in that zone are its A and AAAA records, listed read-only with the interface each comes from; add your own A, AAAA and CNAME records under them. **Listening address**, **Forwarders** and **Reverse zones** are optional.',
      'A client is an interface with **DHCP** on. In another subnet, give its gateway interface a **DHCP relay** (the server’s address). A host’s **Name resolution** card lists its static DNS servers, used when no lease gives any.',
    ],
    notes: [
      'The diagram writes **DHCP** and **DNS** in the server’s badge line and marks each client interface with *DHCP client*; the legend explains them. The checks report a client that reaches no DHCP server and a relay to an address that is none.',
      'Ranges and static addresses are compared only where they can meet: on the segments a scope serves, relays included. Two sites may use the same private range. When the segment can’t be told it is a warning.',
      'Turning a service’s switch off removes it with its scopes or zones, after listing them; one step you can undo.',
    ],
    figures: [['services', 'srv’s Services card in enterprise-campus.yaml: DHCP with its two scopes, DNS with the zone campus.example.']],
  },
  {
    id: 'services-wifi',
    title: 'Add services and Wi-Fi networks',
    steps: [
      'Select a device and open the **Edit** tab. Its **Services** category lists the services it runs, then one line with a switch for each one it could run and doesn’t (more than six fold into **More services**). What the device can’t run is not listed.',
      'Turn a service on: its card appears with its fields, and what it still needs is an error until you fill it in (an NTP server’s **Stratum** or, on a server, its **Upstream servers**, an AAA server’s **Protocol**, **Shared secret** and **Clients**). Nothing is chosen for you. A router, switch or firewall has one list of NTP servers, in its **Configuration** under **Monitoring**; upstream servers an older file wrote in its NTP service go there with **Move to NTP servers**. A device whose own settings name a server’s address or host name (its AAA servers, syslog servers or NTP servers) counts as that server’s client too, without being listed; the server’s card shows it under *From their settings*. A wireless controller has nothing to fill in: it lists the access points that name it. Write a secret as a placeholder such as *<radius-secret>*. Turning it off asks first when values would go or something still names it (access points of a wireless controller); one step you can undo.',
      'An access point’s **Wi-Fi networks** are its own category, marked *Built in* (a router turns **Wireless access** on). Press **+ Add Wi-Fi network** and fill in its **Network id**, **SSID**, **VLAN** (or tick **Untagged**), **Radio** and **Security** (a **Passphrase** placeholder for a Personal one). Add one network per SSID: Staff, Guest and IoT on VLANs 10, 20 and 30 share one radio and one uplink.',
      'Give the uplink the VLANs: a trunk port with *10, 20, 30*. An error names a network’s VLAN that no wired port carries. Connect each client to the radio and choose its **Wi-Fi network** in the cable’s Edit card; the radio takes several connections.',
    ],
    notes: [
      'A client is in its network’s VLAN only: the path tracer and the simulation give it that VLAN’s DHCP lease and keep Guest away from Staff unless a routed path allows it. **Analyze → Weak spots** lists the uplink with every client behind it among the single-component failures.',
      'The diagram writes a device’s services in a line under its type, at most three and how many more; hovering it names them all. Find a Wi-Fi network by its SSID or VLAN (*Guest*, *vlan 20*). There is no radio-frequency or roaming model; a network tunneled to its controller is reported as not simulated. See **private-house.yaml**, **enterprise-campus.yaml** and **dmz-services.yaml**.',
    ],
    figures: [
      ['wifi-edit', 'ap-b’s Wi-Fi networks in private-house.yaml: Internal, IoT and Guest on VLANs 10, 20 and 30 of radio0, each with its clients.'],
      ['services-add', 'srv’s Services card in enterprise-campus.yaml, below its DHCP and DNS servers: NTP with its stratum and AAA with its protocol, its placeholder secret and its clients.'],
    ],
  },
  {
    id: 'applications',
    title: 'Run applications on a device',
    steps: [
      'Select a server, a VM, a container, a storage device or an **Endpoint** that is a host (a PLC, an HMI, a camera, a printer, an IoT device …) and open the **Edit** tab. Turning **Applications** on under **Services** adds its list; a device keeps its type. A TAP, a monitoring System and a Security gateway run none (the switch is not there).',
      'Press **+ Add application**: a new entry opens with the keyboard in its **Profile**, nothing chosen for you. The profiles: **TCP listener** and **TCP client**, **UDP listener**, **UDP client**, **UDP receiver** and **Periodic UDP messages** (one-way), and **MQTT client** (publisher, subscriber or both). Each shows only its own fields; sizes, delays, timeouts, retries, the IP version and the bind interface wait in its closed **Advanced** section, with the modelling defaults as placeholders.',
      'Give a client its **Peer**: an application of another device (*plc/registers*: its port follows from it) or a device, address or host name with a **Port**. The field offers the listeners its profile can talk to. An MQTT client chooses its **Broker** (a device with the MQTT broker service), its **Publishes to** topics and its **Subscribes to** filters (`+` one level, `#` the rest).',
      'Closed, each entry is one line: *Name · profile · port or peer*. **Duplicate** copies one with its own id; **Remove** first lists the applications that name it as their peer (they report their missing peer afterwards). Each is one step you can undo; renaming a device or an application renames the peers that name it.',
    ],
    notes: [
      'A name only labels an application: one called *Modbus TCP* is TCP requests and answers, not Modbus. Two listeners on one port, a listener on a service’s port (NTP 123, MQTT 1883, PTP 319 / 320 …), a peer that is missing or cannot answer this profile and a client identifier used twice at one broker are errors at their fields.',
      'The **ⓘ** beside a profile, a service or a protocol says how far NetAtlas goes with it: *Diagram only*, *Configuration and validation* or *Modeled behavior*. Open it (a click or `Enter`) for two lines: what is simulated, and what is not.',
    ],
    figures: [['applications', 'The thermostat’s applications in private-house.yaml: Local control, a TCP listener, and Cloud sync, a TCP client of web/web, opened with its fields and its closed Advanced section.']],
  },
  {
    id: 'ipv6',
    title: 'Give hosts IPv6 addresses',
    steps: [
      'Select a host interface in the **Edit** tab. Its **IPv6** field is one choice: **None** or **Static** (the addresses written in its address list), **Automatic (SLAAC)**, **Automatic (DHCPv6)**, or **Automatic (SLAAC and DHCPv6)**. Its IPv4 method (**DHCP** or written addresses) is independent: a dual-stack client has both.',
      'On the router’s interface of that link, tick **Router advertisements** and write its **Prefixes** (its own /64s are offered, never filled in). **Advanced** holds the DNS servers it advertises, the managed (M), other (O) and autonomous (A) flags, the lifetimes and the interval, with RFC 4861’s defaults as placeholders.',
      'For DHCPv6, give a DHCP server a scope of the IPv6 network: with an **Address range** it leases addresses, without one it gives DNS servers only. A DHCPv6 scope has no default gateway: hosts learn their router from the advertisements.',
    ],
    notes: ['In a simulation each interface’s status says what it got: *SLAAC address acquired*, *DHCPv6 pending*, *No default router*, *Duplicate address* or *Address deprecated*; **Show IPv6 configuration** lists its addresses with their lifetimes, its default routers and DNS servers. In private-house.yaml the Internal network is dual-stack. Prefix delegation and DHCPv6 relay are not modelled.'],
  },
  {
    id: 'virtualization',
    title: 'Model hypervisors, VMs and containers',
    steps: [
      'A hypervisor is a server with the **Hypervisor** service: select a server, open the **Edit** tab and turn **Hypervisor** on in its **Services** category. Choose its **Platform** (ESXi, KVM, Hyper-V …), optionally its **HA cluster**, and press **+ Add virtual switch**: its **Name**, **Type**, **Uplinks** (the host’s ports, in teaming order), **Teaming** and **+ Add port group** (a name and its VLANs, as on a port, or **Guest tagging**).',
      'Press **+ VM** under *VMs on this host*: a new VM that runs on it. A guest’s first field is **Host**, which offers only the servers that can run it. **The VM is a** says whether it is a *Host* or a *Virtual router or firewall (Layer 3)*. Give it **+ Virtual NIC**: its **Port group** (or a **Passthrough port**) and its address; **Generate** gives it a MAC address with the platform’s OUI. A hypervisor’s own interfaces are **+ Host interface**, each with its **Role**.',
      'A container host is a server (or a VM) with the **Container engine**: turn it on under **Services**, then its **Engine** and add container networks — **Bridge** (its interface, subnet, gateway, NAT and address range), **macvlan** / **ipvlan** (on a parent interface), **Overlay**, **Host** or **None**. **+ Container** adds a container on it; its **+ Network attachment** names the network, takes the **Next free** address and may publish ports (host port → container port).',
      'The physical view draws each guest inside its host, wired to its port group or network, with the uplinks from the host’s ports; dragging a guest moves its host. The logical view shows guests as devices that say where they run (*runs on esx-01*), and a NAT bridge as a network behind its host.',
    ],
    notes: [
      'A guest has no ports, no cables and no location of its own (its host’s). Removing a service its guests run on, or deleting the host, asks first and names the guests; their host then shows as an error until you move or delete them.',
      'The checks report a port group VLAN that an uplink’s switch port doesn’t carry, a guest address in the wrong VLAN, a macvlan network in another VLAN than its parent, a VM HA can’t restart elsewhere and an overcommitted host. Kubernetes is not modelled: a node is a container host.',
    ],
    figures: [
      ['virtualization', 'esx-01 in virtualization.yaml: vSwitch0 with its port groups, the VMs wired to them, a container inside the VM k8s1, the internal vSwitch1, and db1 on its passthrough port.'],
      ['virtualization-edit', 'esx-01’s Services card: the Hypervisor with its platform, HA cluster and inventory, its two virtual switches (collapsed), and the VMs on the host with + VM.'],
    ],
  },
  {
    id: 'device-model',
    title: 'Say what a device is',
    steps: [
      'Select a device and open the **Edit** tab. Its *Identity* card says what it is, in order: **Type**, then **Kind** (optional: the type’s kinds, such as *NGFW* for a firewall or *PLC* for an endpoint, or **Other** with a **Kind name** of your own), then **Role** (optional: *core*, *access*, *spine*, *leaf*, *border* … or your own).',
      'A firewall, an IDS/IPS and an access point have a **Mode**: a firewall *Routed* or *Transparent* (it bridges its data ports and filters what passes), an IDS/IPS *Inline* (between its paired ports) or *Passive* (it receives copies). A System has a **Purpose**, required and not preselected (host, Layer 2 or Layer 3 forwarder, inline, passive monitor, pass-through, external network), and an **Icon** among its purpose’s.',
      'On a **Patch panel**, **+ Panel ports…** creates the ports: each has a front and a back, already joined.',
      'An inline device and a pass-through System have **Port pairs** above their ports: press **+ Add port pair**, choose its two ports and its direction, and on a System the monitor ports that get a **copy** (a TAP). A firewall, an IDS/IPS or a Security gateway lists its **Management interfaces**: never forwarded.',
      'Changing the type, the mode or the purpose asks first when something would no longer fit, lists it and what stays but is then reported, and does it in one step you can undo. Nothing new is chosen for you.',
    ],
    notes: [
      'What a device does follows from these choices, everywhere: in the checks, the path tracer, the simulation, single points of failure and Auto-arrange, which puts a known role in its row. Find and the palette find a device by its role or kind (*core*, *plc*).',
      'A Cloud is an external network crossed as one Layer 3 hop. A public cloud is a group of the kind Cloud region, VPC or VNet with its provider; a VM or container in it may be a cloud instance, without a host.',
    ],
    figures: [['device-model', 'pgw in ot-network.yaml: a System whose purpose is Layer 3 forwarder, with its kind name and its icon.']],
  },
  {
    id: 'interconnects',
    title: 'Model a USB, serial, bus or backplane connection',
    steps: [
      'On each device, add the port with **+ Opaque port** under **Ports** (*Port stack* *Opaque*): it has no network stack (no address, VLAN or MAC), and nothing of the IP side ever uses it.',
      'Add an **interconnect** (in the YAML: *interconnects:*). Its **Topology**: *point to point* (two ports) or *shared* (a bus or backplane with several attachments). Its **Technology** and version (*USB* *2.0*, *RS-485*, *CAN FD*, *VME*: suggestions, any text), and optionally the **Protocol** over it and the **Connector**.',
      'Its **Access**: *peer* (every participant sends its own data) or *controller / target* (controllers initiate). Each endpoint gets its **role** (Controller, Target, Controller and target, Peer, Monitor) and its **Data** direction (*both*, *send*, *receive*): the direction is written there, never taken from the order of the endpoints.',
      'A fabric switch or an active hub passes data between its ports only where you say so: on a **System**, add a transit group of its opaque ports under **Transit** (*opaque_transit*). Two connections of the same technology are never joined otherwise, and a transit group converts nothing, except on an **Adapter** or an **I/O module**, which may join connections of different technologies (a USB–GPIB adapter).',
      'In a simulation, **Network events → Send illustrative data**: choose the interconnect, who **initiates** it, where the data comes **from** and where it goes **to**. A controller reads a target by choosing the target as the source. **Non-IP failures** fail an interconnect, detach one attachment or shut a port; restore them from **Active events**. A failure while data is on its way stops it there.',
      'To have an interconnect carry data whenever the simulation runs, open its **Illustrative data** in the Edit tab and press **+ Add illustrative data** (in YAML: `traffic:`). Each transfer has who it is **Started by**, where the **Data** comes **from** (empty: the one who starts it), one or more recipients, an **Interval** and optionally a **Count** and a **Size**. The first one is filled in with a way the roles allow. A recipient the data can never reach is named there with the reason. In the simulation it is drawn every time, shown or hidden with **Non-IP data** in the setup’s list.',
    ],
    notes: [
      'The built-in example **vme-rack.yaml** is such a system, and a starting point for your own: a VME64x crate whose CPUs and I/O boards share the VMEbus backplane and a switched serial fabric overlaid on it (through a switch card with a transit group), a MIL-STD-1553 bus with a monitor, a CAN bus of peers, RS-232 console lines both ways and a GPS line one way, and a USB log stick — and a VME Layer 2/3 Ethernet switch board (a fictional model) that gives every board its IP connection over the backplane and routes the crate to the operators’ LAN. Each interconnect carries its traffic while the simulation runs, and the Ethernet side its applications (a telemetry poll, console sessions, syslog).',
      'The physical view draws a point-to-point connection as a dashed line labelled with its technology and direction (*USB 2.0 ↔*, *RS-232 →*), a bus as a bar you can move with a tap and role badge per attachment, and opaque ports as diamonds. The **IP** and **Non-IP** switches show one side or both; the logical view never shows them. Find (`/`) finds them by technology, protocol or port.',
      'The data is illustrative: it shows where data can go and why it can’t, one way and without a reply. Nothing of USB, RS-485, CAN, VME or any protocol over them is simulated, and the packet inspector says so.',
    ],
    figures: [['interconnects', 'A USB line and a one-way serial line, an RS-485 bus with its controller and targets, and a fabric switch passing SRIO between its payload cards.']],
  },
  {
    id: 'equipment',
    title: 'Equipment, signals and power',
    intro: 'NetAtlas is not only for computer networks: the electronic systems around them (a lab setup, a test bench, a machine, an automation cell) are modelled with the same devices, ports and interconnects. There is no free-form device: thirteen equipment types cover a wide range, and a **Component** names anything else.',
    steps: [
      'Choose the device’s **Type**: **Controller** (PLC, motion controller, microcontroller, FPGA, single-board computer, DAQ, safety controller, robot), **Drive** (stepper, servo, frequency inverter, piezo or valve driver), **Actuator** (motor, linear or rotation stage, goniometer, valve, pump, shutter, gripper, heater), **Sensor** (temperature, pressure, position, limit switch, flow, level, force, vibration, humidity, current, voltage, light), **Detector** (photodiode, PMT, camera, spectrometer, particle), **Instrument** (oscilloscope, multimeter, signal generator, spectrum, network or logic analyzer, lock-in, power meter, counter), **Source** (laser, light, X-ray, RF), **Power** (power supply, UPS, PDU, battery, converter), **I/O module** (digital or analog I/O, fieldbus coupler, remote I/O, ADC/DAC), **Adapter** (USB–serial, USB–GPIB, CAN, protocol converter, level shifter), **Connection box** (breakout, junction, terminal block, feedthrough, patch), **GNSS receiver** (see *Time and position by satellite*) or **Component**. Then its **Kind**; every type offers *Other*, which needs a name.',
      'Give the device its ports under **Ports**: **+ Interface** adds a network port, **+ Opaque port** one with no network stack (*Port stack* **Opaque**). A device with only opaque ports is normal here: no address, no cable, and no warning for it. Such a device shows no Management or Services. It may also have a network interface (an address, DHCP, ping; it forwards nothing) next to its opaque ports, such as a motion controller on Ethernet.',
      'Join the ports with an **interconnect** and give it a **Class**: **Data** (a bus, USB, a serial line, GPIB: the default), **Signal** (an analog or digital signal, a trigger, an encoder, step/direction, motor phases) or **Power** (a supply line). The **Technology** is text, with suggestions by class (*GPIB*, *TTL trigger*, *Step/Dir*, *24 V DC* …).',
      'On a **signal**, each end is an output, an input or both (**Data**: *send*, *receive*, *both*); a probe is a **Monitor** that only receives, such as an oscilloscope channel on a trigger line. On **power**, each end is a **Supply** or a **Load** (required); a load fed by two supplies is allowed.',
      'A **Power** device (a PDU) or a **Connection box** (a breakout) passes a signal or power through only where you say so: under **Transit** (with two or more opaque ports), a transit group (*opaque_transit*) of its ports, all of one class. An **Adapter** or an **I/O module** may also join data connections of different technologies, so that a PC, a USB–GPIB adapter and an old instrument are one data path.',
      'Open a device’s **Details** tab: **Powered by** names its supplies, through PDUs and connection boxes, **Supplies** what it feeds, and its signal inputs and outputs are listed.',
      'An access point, a phone or a camera powered by its network cable: under **More** on its port, set **Powered over Ethernet** to *true*. It goes off with the switch, the cable or the supplying port, as with a power line.',
    ],
    notes: [
      'To model a motion setup: a motor driver or stepper driver is a **Drive**, a translation stage an **Actuator** (kind *Linear stage*), a connector box a **Connection box**, a limit switch or a position encoder a **Sensor**, a photodiode or camera a **Detector**. A value that is not a type, such as `motor_driver` or `psu`, is reported with the nearest type as a suggestion.',
      'Use **Controller** for automation equipment and an **Endpoint** for an IT-side host (the control PC, an HMI). The endpoint kinds PLC and HMI stay valid.',
      'Signals and power are documentation with checks of their structure (an output, an input, a supply, a load). They carry no illustrative data and nothing electrical is checked: voltages, currents, impedance and polarity are text. In **What breaks**, **Weak spots** and the simulation, a device goes off when all its supplies are lost.',
      'The built-in example **lab-setup.yaml** is a motion test bench: a PC and a motion controller on Ethernet, three stepper drives, an XY stage and a rotation stage, limit switches, a photodiode on a DAQ unit, an oscilloscope probing the laser trigger, a 24 V supply through a breakout box and a USB–GPIB adapter to an old multimeter.',
    ],
  },
  {
    id: 'gnss',
    title: 'Time and position by satellite',
    intro: 'A GNSS receiver (GPS, Galileo …) gives a network its time, its position or both. NetAtlas follows a clock or a position consumer to the receiver, its cable, its antenna and their power, and says what is left when one of them fails.',
    steps: [
      'Add a device of the type **GNSS receiver**. Under **GNSS reception** choose its **Mode**: *Timing* for an antenna that never moves (with a **Survey-in** or a **Fixed position**), *Position* for a vehicle. **Satellite systems** and **Bands** say what it receives.',
      'Add the antenna: a **Sensor** of the kind *GNSS antenna*. Under **Antenna** state its type and whether it has an amplifier, which needs power: over the RF cable, or by a power line of its own.',
      'Give both an **+ Opaque port** and choose what it **Carries**: *GNSS antenna signal (RF)*. Join them with an **interconnect** of the class **Signal**, the antenna as the sender. A splitter is a split of the cable and an amplifier an adapter on it (*Cable parts*).',
      'A receiver’s other outputs are opaque ports too: a pulse per second, 10 MHz, the time of day, IRIG-B, or position and navigation data. Position over IP is a relation of the protocol *nmea*; its last endpoint is the source.',
      'In the clock’s **PTP** or **NTP** service open **Clock reference** and press **+ Add reference**: its own receiver, or the port a pulse or a time line comes in at. The first usable one is taken; the arrows change the order. **Holdover** says how long the clock stays within its specification without them.',
      '**State** says what the clock has now, and what it announces after a loss: clock class 7 during the holdover, then 52; an NTP server keeps its stratum, then has 16.',
      'Switch the antenna or the receiver off in **Analyze** to see which clocks and devices lose their time or position. **Weak spots** finds the one antenna, cable or supply that everything hangs on.',
      'A simulation plays the loss: a PTP clock announces class 6, 7 during the holdover, then 52, and the best master clock election runs again; an NTP server keeps its stratum during the holdover, then has 16; a device loses its position and gets it back.',
      'In **Simulate → Experiments…** the faults are **GNSS signal lost**, **Jam GNSS**, **Spoof GNSS** and **GNSS signal back** on a receiver or antenna, and **Fail** and **Restore** also take an interconnect. Observe **A clock’s reference** and **A position is available**. The example **gnss-timing-position.yaml** has three such experiments.',
    ],
    notes: [
      'A **Military signal** is configuration only: its key is written as a reference, never the key itself, and no cryptography is simulated. That a receiver resists jamming or rejects spoofing is what the model states. Wherever a result rests on it, NetAtlas says *as stated*.',
      'An expiry date is compared with **Date of the model** (**Edit model settings**), never with the clock of your computer. Without that date it is not checked.',
      'No signal level, satellite geometry, time step or drift is computed. A simulated result follows the rules above and verifies no receiver: where it rests on resistance to jamming or spoofing, that is **as stated** in the model.',
    ],
  },
  {
    id: 'vpn-gateway',
    title: 'Configure a VPN gateway',
    steps: [
      'Give a device the type **VPN gateway**. Its **VPN** category is built in, so it has no switch. Nothing is chosen for you: its **Operation** and **Technology** are errors until you set them.',
      '**Site to site:** add its **Tunnels**, tunnel interfaces of the device, each with its source (the local end) and destination (the peer). **Remote access:** its **Listener** (the interface its clients connect to) and its **Client pool**. Both: the **Protected networks** behind it.',
      'For an IPsec or WireGuard peer that is a gateway of the model, **Fill from the model** proposes its subnets or allowed addresses from the two gateways’ protected networks. It changes nothing until you press it.',
      'When a **NAT** is between the two ends of an IPsec tunnel, there is nothing to set: they find it and go on in UDP 4500. The firewalls on the way then need rows for **UDP 500 and 4500**, not for ESP, and a gateway behind the NAT that waits for the other needs port forwards of both. **Trace path** says which one is missing.',
      'An IPsec peer shows what most tunnels need. **Different ciphers for the data** holds a second encryption and integrity; empty, the ones above serve the key exchange and the data. **More…** holds both lifetimes, perfect forward secrecy, dead peer detection and who starts the connection; with a certificate the two identities and the CA stand in sight. A gateway that runs IPsec and WireGuard names the other one under **Second technology**; each then has a card of its own.',
      'Route the protected networks through the tunnel (a static route via the peer’s tunnel address, or a routing protocol over it), and trace a path across: the trace shows the encapsulation and its underlay.',
    ],
    notes: ['A VPN gateway forwards only to and from its VPN: traffic between its other interfaces is refused, in the trace and in the simulation. Under **Services** it can run **NTP**, and so give the devices behind it the time. A router or a firewall can run the VPN as a service instead and forward everything else as usual: see **dmz-services.yaml**.', 'When both ends of a tunnel write their settings (IKE version, ciphers, DH group, authentication, identities, subnets), NetAtlas compares them. If they can’t agree, **Problems** names the setting, and the tunnel does not come up in **Trace path** or in the simulation. Keys are never compared.'],
  },
  {
    id: 'separation',
    title: 'Separate two security domains',
    steps: [
      'Give a device the type **Security gateway**. Its **Domain separation** category is built in. Choose its **Implementation**, which has no default: a **filtering bridge** (permitted frames pass unchanged; one network on both sides), a **filtering router** (permitted packets are routed) or a **protocol break** (nothing passes through: a transfer ends at the gateway, which starts a new one of its own).',
      'Add its two **domains**: a name each (*Red* and *Black* are only suggestions) and their data interfaces. Tick the **Permitted directions**. List the gateway’s **Management interfaces** apart: they are never forwarded.',
      'Add **rules**: each permits a transfer from one domain to the other, for a source, a destination, a protocol and ports — every field written (*any* when you mean any). The first matching rule permits; everything else is denied, both ways. A protocol break needs a **transfer profile** for each permitted transfer (HTTPS, DNS or syslog: where it listens and where it sends the new transfer).',
      'Check it with **Analyze → Trace path…** and a **Service** (*tcp/443*): a permitted transfer passes (a protocol break shows **Leg 2**, its own transfer), anything else stops at the gateway with the reason. Start a simulation to see both legs and the denials in the timeline.',
    ],
    notes: [
      'A permitted transfer’s replies come back; starting a transfer the other way needs its own direction and rule. The ports say their domain in the diagram, and the Details tab lists the policy in order.',
      'This is a model of how such a boundary behaves, not of a particular product, and no assurance of a real device’s separation. See **cross-domain.yaml**.',
    ],
    figures: [
      ['separation', 'cdg in cross-domain.yaml: the protocol break between Red and Black, each port with its domain, the management network apart.'],
      ['separation-edit', 'cdg’s Domain separation: its implementation, the two domains, the permitted direction and the transfer profile web.'],
      ['separation-trace', 'Communication from red-ws to the gateway with the service tcp/443: leg 1 ends at cdg, leg 2 is the gateway’s own transfer to black-web.'],
    ],
  },
  {
    id: 'sim-dhcp-dns',
    title: 'Follow DHCP and DNS in a simulation',
    steps: [
      'Open **enterprise-campus.yaml** and start a simulation. As the links come up, every DHCP client sends a **DHCPDISCOVER** at the same time; the server answers *DHCPOFFER 10.20.10.100 · lease 1 d*, the client requests it and gets a **DHCPACK**. The server *srv* is in another VLAN: each DISCOVER reaches it through the relay on *core1*.',
      'The lease is written into the client’s line in the diagram: *10.20.10.100/24 (DHCP lease)*. Everything else the client sends waits for it (the log says so). It renews at half the lease, rebinds at seven eighths, and loses the address when the lease ends; a full pool doesn’t answer, and the client tries again with longer and longer pauses.',
      'Test traffic and **Send network packets** to a host name ask DNS first (*DNS A? srv.campus.example*, answered *DNS A srv.campus.example = 10.20.30.10*), then connect; a name missing from the server’s zone ends in NXDOMAIN, an unreachable server in a timeout.',
      'Click the server for **Show DHCP leases** and **Show DNS zone**, a client for **Show DNS cache**.',
    ],
    notes: ['One lease per interface; IPv4 DHCP crosses relays, DHCPv6 is served on the server’s own link only (no DHCPv6 relay). A negative DNS answer is cached for the zone’s TTL; the resolver asks only the model’s servers. The model is never changed: after the simulation the client’s line says the lease is assigned in a simulation.'],
    figures: [['dhcp-sim', 'The simulation of enterprise-campus.yaml: the clients’ leases in the diagram, and srv’s DHCP leases in the simulation panel.']],
  },
  {
    id: 'pppoe',
    title: 'Model a DSL line with PPPoE',
    steps: [
      'Open **private-house.yaml** and click the port *wan* of the DSL router. **PPPoE** beside its addresses is on: the provider assigns the address. Below are the user name and the password of the login. The password is a secret reference, never the password itself.',
      'The provider is the router *isp*. Its service **PPPoE server** has the access interfaces, the address pool, its own gateway address, the DNS servers and the session limit (24 h).',
      'Start a simulation. The router dials in and gets its address, its default route and its DNS server. The address is written into the port’s line in the diagram.',
      'Click the port *wan* and choose **Reconnect (PPPoE)**, or press **Reconnect** in **Interface actions**. The address is gone at once, with the NAT translations to it: open connections break. The next session has another address.',
      'Click *isp* for **Show PPPoE sessions**.',
    ],
    notes: ['A NAT rule on such a line names the interface (*translation-ip: wan*), not an address. The **Problems** tab warns when a NAT rule, a tunnel, a VPN peer or a DNS record names an address that changes. The login is not checked in the simulation.'],
  },
  {
    id: 'sim-virtual',
    title: 'Follow virtual networking in a simulation',
    steps: [
      'Open **virtualization.yaml** and start a simulation. A virtual switch learns its guests, never its uplinks, and sends what isn’t theirs by its teaming’s uplink: active / standby uses the first that is up.',
      'Click **esx-01**’s port **vmnic0** and **Shut interface**: after the teaming failover detection (1 s) the switch fails over to vmnic1 and sends a **RARP** for each guest, so the switches learn where they are now. **No shut** and it fails back.',
      'Click **esx-02** and **Power off**: its VMs go down with it, and after the HA cluster’s **VM restart time** they restart on esx-01, drawn inside it for the rest of the simulation. *db1*, bound to a host port by passthrough, can’t move.',
      '**Send network packets** from *web* (a container behind docker-01’s NAT) to *pc1*: the log shows the **SNAT** to the host’s address and the reply translated back; a test from *pc1* to docker-01 on TCP 8080 reaches *web* by its **published port** (DNAT). **Stop container engine** on docker-01 stops its containers; started again, each comes back as its **restart policy** says.',
    ],
    notes: ['The VM restart time, the failover detection and the container start time are Simulation attributes of the host (in its **Simulation & attributes**, under the Hypervisor, the virtual switch and the Container engine); the restart policy is the container’s. A VM drawn in its new host is the simulation’s picture only: the model is never changed.'],
    figures: [['sim-ha', 'The simulation of virtualization.yaml after esx-02 was powered off: app1, vr1 and lab1 restarted on esx-01, marked as moved.']],
  },
  {
    id: 'sim-multicast',
    title: 'Join a group and follow a multicast stream',
    steps: [
      'Groups and streams belong to an interface: in the model (its `multicast:` block, with `join` and `streams`), or during a simulation from **Join multicast group** and **Start multicast stream** under **Network events** (a host’s menu opens them with the host filled in). Choose the host and its interface (each as *name - address*), write the group (and, for a source-specific group in 232.0.0.0/8, its **Sources**, which appear only then) and, for a stream, its **UDP port**, interval and size; then **Join group** or **Start stream**. The button stays disabled, with the reason under it, until the simulation can carry it out. A stream’s **Interval** is simulated time: its first datagram goes at once, then one every interval (see *Follow the messages: pacing and speed*). Start several: each has its own schedule, its own event and its own traffic (its UDP port, its id in the packet inspector and the event’s details).',
      'The routers elect an IGMP querier per subnet, the hosts report their groups, the switches learn the member ports, and the PIM routers build the tree from the source (through the rendezvous point for any-source groups). The stream’s dots are diamonds and split where it is replicated.',
      '**IGMP / MLD snooping is each switch’s own setting**, chosen per VLAN in its **Edit** tab: the **VLANs** table under **Interfaces & VLANs** has a snooping switch in each row (*not stated* warns until you choose; **State all unset: Off** states the rest; in the file `igmp_mld_snooping`). Enabled, each port of the VLAN has a role for a group: a **member port** (a member of that group reported there), a **multicast router port** (a query or PIM Hello came in there: a multicast router or the VLAN’s querier is behind it — it gets every group, members or not, and is no membership; an uplink or a Layer 3 device behind a port does not make it one), the **ingress port** (never sent back), or none. A group goes to its member ports and the router ports. A group nobody joined (unregistered) goes by the VLAN’s **Unregistered multicast** setting (in the file `unregistered_multicast`): **To the router ports only** (the default, as RFC 4541 requires: nothing to the hosts, and nowhere if the VLAN has no router port) or **Flooded to every port** (which the RFC allows). Disabled (or not configured), multicast is flooded in the VLAN. Reports go to the router ports only, so each switch on the way to the querier learns the port its member’s report came in on — nothing is copied between switches; queries and routing protocols’ link-local groups are always flooded. A membership applies to the very next packet. **Without a querier**, a snooping VLAN learns no router port: a stream stays at the first switch and a member’s report never leaves the switch it reached — give the VLAN a querier (a multicast router, or a switch’s snooping querier). Snooping never routes: on a Layer 3 switch, multicast crosses into another VLAN only with PIM and a member there.',
      '**The querier election** starts by itself with the simulation. Every querier candidate — a router’s interface with IGMP / MLD (its `igmp_querier` on, the default), a switch’s VLAN with the snooping querier on, snooping enabled and an address there — queries at once, taking itself for the querier for now, and sends its **startup queries** (robustness of them, a quarter of the query interval apart). Whoever hears a query from a **lower address** stops: the lowest address of each LAN wins and, once its startup queries are sent, queries every query interval. A non-querier takes over when it hears nothing from the querier for the other querier present interval (robustness × query interval + response interval ÷ 2); a querier powered on again (or its interface back) starts afresh and wins again if its address is lower. Only the queries that reach a candidate count: two LANs with the same VLAN ID elect apart, and a router can be the querier on one interface and not on another. Enabling snooping makes no candidate.',
      '**Every snooping switch shows its role in each VLAN** where its snooping is enabled, always, beside its box: one badge per VLAN, in VLAN order — four VLANs, four badges. Each says the switch’s own part and, apart from it, whether the VLAN has a querier: **★ VLAN 10 · Querier** (it is the elected querier), dashed **☆ VLAN 10 · Querier (startup)** (its startup queries), **◇ VLAN 20 · Standby** (a candidate that yields to another querier), **✕ Candidate down**, **○ VLAN 30 · Snooping · querier heard** (no candidate; a querier queries there) and dashed grey **○ VLAN 40 · Snooping · no querier**, **⏻ Off** or **⏻ Booting** while the switch is powered off or still booting. They follow the protocol — the queries that reach that switch in that VLAN — never the configuration alone, and stay while your events are in front. The tooltip (and a screen reader) gives the details: who the querier is and behind which port, the router ports, where unregistered multicast goes; the switch’s **Show snooping table** lists the same lines. Each badge’s border fits its words; a block keeps its place while the roles change; it sits beside the box where nothing else is drawn. A router marks the **active querier** of each of its LANs beside its status: **Querier · VLAN 10** (several LANs: *VLAN 10, 20*, more: *3 LANs*), dashed **Querier (startup) · VLAN 10** while it sends its startup queries, **Standby · VLAN 10** (grey) for a candidate that yields. The marks follow the election’s state, and the tooltip names the LAN, the interface, the address and the next deadline (*startup query 2 of 2 due at t = 33.3 s*, *it takes over at t = …*). A router candidate configured off or one that is down has no mark; **Show querier election** (a router’s or a switch’s menu) lists every candidacy with its role, the querier it yields to and how long until it would take over. A host’s **Show group memberships** says who queries its LAN (the last query it heard), or that it heard none.',
      '**Members stay members** until they leave: a host that joined answers every query (after a random delay up to the response interval; an IGMPv2 host stays quiet when another member answered first), and its answers keep what the switches and routers learned alive; no second Join is needed. If its answers can’t get through (its cable down), the network forgets it after the membership interval while the host still wants the group, and learns it again from its next answer.',
      '**Leave multicast group** (right below Join multicast group, also in a host’s menu, and the **Leave group** button of its join): choose the host, its interface and one of that interface’s groups (IGMP or MLD by its family; none is chosen for you). Its membership ends at once — no later answer for the group, whatever queries come — and its leave goes out like any report (an IGMPv2 Leave, an IGMPv3 / MLDv2 report that blocks the group), drawn and inspectable. Its event follows what the network had learned on the host’s way: *leave sent · cleanup pending*, then *removed at sw (VLAN 10, port p4)* once the querier’s group-specific queries went unanswered there — exactly robustness × the last member query interval after the leave (2 × 1 s by default); until then the port still gets the group, and a dot’s inspector says *member port, leave pending: it goes in 1.2 s …*; the next datagram after that finds it gone, or *kept … another member there answered* where another member still wants it (one behind the same port, another on the router’s LAN). The stream goes on for the others; only the way to this host closes.',
      'In the private house, start a stream from the **thermostat** (VLAN 20) to 239.20.0.1: dist sends it up to the core (its router port: the core is the snooping querier of VLANs 10, 20 and 30) and the core sends it nowhere, its event says *stops at core*. **Join multicast group** with the **tv** on the same group: now the core sends it towards ap-b and the TV, and nowhere else; leave, and after the last member queries it stops again. The same in VLAN 10: a stream from the **laptop**, then the **nas** joins its group: its report is learned at the core’s port nas and the next datagram reaches it. The TV in VLAN 20 joining the laptop’s group gets nothing: the core routes no multicast between VLANs.',
      '**Why a packet went where it went:** open a multicast dot in the packet inspector. *Switching at dist (sent this hop)* and *Switching at core (where it arrived)* list each port: **→ up: sent — multicast router port (4 min 50 s left)**, **✕ ap1: not sent — no member and no multicast router port**, **✕ ap2: not sent — ingress port**; a Layer 3 switch adds *Routing at core* (its outgoing interfaces, or why none, e.g. it runs no PIM). The snooping table tells router ports (*every group goes there … not a membership*) from member ports (*member port: IGMPv3 …*).',
      'The tables, from a device’s menu, in the simulation panel (they update while they are open): a host’s **Show group memberships** (its own groups, version, filter and what it received; who queries its LAN), a router’s or a switch’s **Show querier election**, a switch’s **Show snooping table** (per VLAN its router ports and each group’s member ports with version, sources, reporter and time left; under it each VLAN’s setting and what it means), a router’s **Show IGMP / MLD groups** (its interfaces’ members, the querier) and **Show multicast routes**. The Status table shows each stream and each member (*Receiving* or *Lost*).',
      'Their packets are drawn like those of **Send network packets**, whatever protocols and senders are ticked (a model without multicast has none to tick): the join’s IGMP / MLD reports from the host’s interface (and what they cause at once: a multicast router’s PIM Join towards the source or RP, its group-specific query after a leave), the stream’s datagrams from its source and each copy the switches and routers make, as far as the simulation forwards them. Where they stop (a router that runs no PIM, a switch whose snooping knows no member and no router port, a VLAN’s end), the stream’s event says so. A dot opens the packet inspector; the event’s **Details** open its first message; the event log marks them **Test**.',
      'Both are listed under **Active events**. A join is *In progress* until a multicast router records the membership (*membership recorded by core1:Vlan10*), or until its reports are sent without any router recording it (*a member on its own segment only*); then it is *Completed*, and the membership stays, with **Leave group**. A stream is *In progress* (*Paused* while the simulation is) until **Stop stream**, which cancels its later datagrams; its line says its interval (*every 1 s of simulated time*), counts the datagrams its source sent (the copies multicast makes are not counted) and, apart from them, those each member received. Its source powered off, it sends nothing (*not sending: srv is off*) until it is up again. A host’s menu also leaves its groups and stops its streams, those of the model too. Fail a link on the tree: the routers’ RPF interfaces change, they join the new way and prune the old, and the members receive again.',
    ],
    notes: ['The election follows RFC 9776 / RFC 9777 (IGMPv2 / v3, MLDv1 / v2): the lowest address wins, the startup queries and the other querier present interval as specified; IGMPv1 is not simulated. All IGMP / MLD timers run on the simulated clock (in Real time pacing it follows real time).', 'The consistency checks report a switch VLAN without a snooping choice (a warning), receivers without a querier in their subnet, sparse-mode groups without a rendezvous point, and a router whose route towards a source has no PIM neighbour.', 'A router keeps a member of named sources (an IGMPv3 / MLDv2 join with `sources` in the model) and a member of every source apart on one LAN: while someone there wants every source, every source is forwarded; when that membership ends, only the named sources stay. No group-and-source query is sent. An IPv6 stream goes from its interface’s global address, its MLD messages from the link-local one.', 'Snooping forwards by group: an IGMPv3 / MLDv2 member’s sources are shown in the snooping table but not filtered at the switch. A switch’s snooping querier sends IGMP queries only; IPv6 members are learned from their own reports. Memberships age in simulated time (robustness × query interval + response interval).'],
    figures: [
      ['querier', 'The querier election in the internal example multicast-querier.yaml: q1 (10.5.0.1) is the elected querier of VLAN 10 (its mark beside its status); q2, a candidate with a higher address, is on standby.'],
      ['mroutes', 'r1’s multicast routes in the simulation panel: the RP, the shared tree (*, 239.1.1.1) and the sources’ trees, each with its incoming and outgoing interfaces.'],
    ],
  },
  {
    id: 'sim-apps',
    title: 'Start applications and follow MQTT',
    steps: [
      'Applications send nothing by themselves. In **Network events**, open **Start application**, choose a **Device** (a device with only listeners is listed as *listeners only*) and its **Application**, and press **Start application**. One with **Starts** *With the simulation* starts by itself 3 s after the simulation does — or, when its device is not operational then (booting, powered off, a guest waiting for its host), 3 s after the device has booted; meanwhile its status says *Waiting*. It starts once: a run of it still going on is not started again, also not after a reboot; a configuration problem is said and not tried again.',
      'A client connects, sends its request and waits for the answer, with its timeout and retries; a periodic sender repeats every interval of simulated time, its count or until stopped. **Active events** shows each start as one entry with what each message came to — one outcome per message, from its last attempt (sent, or not sent because its device was off); its retries are counted apart — and its **Stop**. Stop works as long as the run is active, also while its last message is still on its way (waiting for its address, its neighbor, its connection or its answer): nothing more is sent and no retry follows; what is already on its way finishes.',
      'In ot-network.yaml start hmi-1’s *Temperatures* and plc-1’s *Telemetry*: the PLC connects to edge-1, the broker, and publishes its temperature and its pressure every 5 s; the broker forwards the temperature to the HMI (its filter *plant/cell1/+/temperature*) and the pressure to nobody. eng-ws’s *Alarm log* subscribes to a filter nothing matches and receives nothing.',
      'On the broker, **Show MQTT sessions** lists its clients and their subscriptions; on a client, **Show MQTT clients** its state, publications and what it received by topic. A message’s dot opens its inspection: its type, topic, QoS and packet id, and its payload’s size, never its contents.',
    ],
    notes: ['MQTT 5.0 with clean sessions (Clean Start, session expiry 0): QoS 0 and 1 (no QoS 2; a PUBLISH is never sent again while connected, 5.0 §4.4), reason codes, keep-alives, a reconnect after a lost connection (every 5 s), UNSUBSCRIBE and DISCONNECT when stopped. A periodic publisher keeps its schedule across a lost connection: a publication that falls while it is not connected is not sent (nor counted toward its number of messages), the next one is once it is connected again. Packet identifiers run from 1 to 65535 and skip those still waiting for their acknowledgment; topics, filters and client identifiers count in UTF-8 bytes. Every message goes through the broker over TCP; nothing is IP multicast.'],
  },
  {
    id: 'sim-time',
    title: 'Follow time synchronization: NTP and PTP',
    steps: [
      '**NTP**: a device with a stratum serves time as a reference. One with upstreams is *Unsynchronized* (stratum 16) until an upstream answered, then *Synchronized* to it at one stratum more; after 8 unanswered polls it is unsynchronized again. **Show NTP status** lists its upstreams, their last answer and its source. No offset is computed.',
      '**PTP**: give each clock the **PTP** service — its **Clock function** (ordinary, boundary, transparent), its **Profile** (only the first, IEEE 1588-2008 Default, E2E over UDP/IPv4, is simulated; the others are for the device configuration), its **Domain**, its **Interfaces** and, for an ordinary clock, its **Role** (may become the grandmaster, or receiver only). The data set (priorities, clock class), the intervals, the transport, the delay mechanism, the clock step, the clock’s offset and drift and the timestamping are in **Advanced**.',
      'Start a simulation: the clocks elect the grandmaster from their Announces, and the slaves measure offset and path delay with Sync, Follow_Up, Delay_Req and Delay_Resp. Each clock gets a mark on its box: **★ PTP · Grandmaster**, **✓ PTP · Synchronized**, **PTP · Acquiring** (dashed: its servo not locked yet; *Listening*: no master heard yet), **✕ PTP · Holdover** or **✕ PTP · Unsynchronized** (dotted: no Sync, or no master), **PTP · Transparent clock** (never a source). Its tooltip says why; **Show PTP clock** lists its ports and their states, data sets, grandmaster, last offset and path delay.',
      'In timing-ptp.yaml, gm-a is the grandmaster through the transparent clock sw-a and the boundary clock rt. **Power off** gm-a: after three missed Announces gm-b takes over, and rt and the receivers follow; **Power on** gm-a: it wins again.',
    ],
    notes: ['A clock is *Synchronized* after three offsets in a row below 1 µs (hardware timestamps) or 100 µs (software): the model’s rule, not a guaranteed accuracy. Every clock is a modelled local clock beside the simulation’s time, which it never moves. Holdover quality (drift), one-step clocks, peer delay, gPTP and TSN are not modelled; an NTP server takes its time from the PTP clock of its own device only where its reference says so.'],
    figures: [['ptp', 'Cell A of timing-ptp.yaml in a simulation: gm-a the grandmaster, gm-b synchronized to it, sw-a the transparent clock between them.']],
  },
  {
    id: 'sim-broadcast',
    title: 'See a broadcast domain and a broadcast storm',
    steps: [
      'During a simulation, click a device or a cable and choose **Highlight broadcast domain** (for a device with several interfaces, or a cable with several VLANs, choose one). The devices, ports and cables a broadcast reaches from there are marked, the rest dimmed; routers end it. Choose **Clear broadcast domain highlight** to remove it.',
      'A loop of switches whose **Spanning tree** is **Off** (Layer 2, or a switch’s Simulation section) storms: the first broadcast comes back, circulates and multiplies. The banner and the simulation panel warn; the event log shows the storm and MAC addresses moving between ports.',
      'End it by failing one of the loop’s cables or setting the spanning tree back on. **Storm control** on a switch (its Simulation section) drops the looping frames at its ports.',
    ],
    figures: [['bc-domain', 'Highlight broadcast domain from the lab host: its switches, ports and cables marked, both cables between the switches among them (their spanning tree is off).']],
  },
  {
    id: 'sim-fail',
    title: 'Fail links, flap, shut and power off',
    steps: [
      'During a simulation, click a cable for **Fail link**, a relation for **Fail link**, a device for **Power off** or **Shut an interface…**, an interface for **Shut interface** or **Start flapping**. Flapping is an interface’s action, never a cable’s: the port goes down and up, its cable with it, while the port stays administratively up (a cable’s menu has no flapping, and the simulation refuses a cable as its target). Or open **Interface actions** under **Network events** in the **Actions** panel: choose the device and its interface, then **Shut interface** or **Start flapping**. The form shows the interface’s state, whatever changed it: shut, it is marked *⏻ Shut: administratively down* and its button is **Bring interface up**; flapping, it is marked *↯ Flapping* with the cycle and its button is **Stop flapping**. The state says the administrative state and the link apart: after **Bring interface up** the interface is administratively up, but its link stays down while something else holds it (*link down (dsl-router is off)*). A button that doesn’t apply is disabled and the line under it says why (no cable; shut: bring it up first). **Shut interface** while it flaps stops the flapping first, so no flap transition scheduled before can bring it up again. **Stop flapping** cancels the flap’s later transitions and leaves the cable as it would be without the flapping: up again, unless a shut, a failed cable or a device off holds it down. One flapping per cable (from one of its ends: the other end’s form says so); a shut interface doesn’t flap. Flapping follows the Layer 1 parameters (down 5 s, up 10 s, 3 cycles by default), shown in the form. Several events can be in effect at once.',
      'Watch the reaction: frames on a cable that went down are lost (✕), its ports notice after the loss-of-signal detection time, others when their timers run out (OSPF’s dead interval, BGP’s hold time, BFD), adjacencies go down, routes are recomputed after the route recomputation delay and traffic takes another way, or is lost.',
      '**Every device’s status in the diagram.** While a simulation runs, each device has a small status indicator on its box’s edge: an LED and a word. **Operational** (a green LED): powered on and booted. **Powered off** (red, a red frame; the box gets a dotted red outline). **Booting** (blue, dashed) after **Power on**, until its boot time is over, then *Operational* again. An external network says **External**, a patch panel, a TAP or a pass-through **Passive** (a hollow grey LED): they have no power state of their own and no **Power off**; *Unknown* would mean the simulation has no state for it. The indicator sits on the top edge where nothing else is drawn (else the bottom edge): no name, address, port, cable or other indicator under it, and the box never moves or resizes. Its tooltip and the device’s menu say the state with its time (*Powered off at t = 12 s (down with its host esx-02)*, *Booting: powered on, up at t = 45 s*); the diagram’s accessible name lists the devices powered off or booting; the **Legend** tab explains the colours. It is the state the simulation forwards by: a device off or booting takes no part. Only the device itself counts: a shut interface, a cable down, a peer away, a blocked packet or an unreachable destination never mark a device off, and *Operational* doesn’t promise that its interfaces, services or destinations are reachable. Exiting the simulation removes the indicators; opening another model clears every state.',
      '**Active events** in the Actions panel lists them all with their way back: **Restore**, **Stop flapping**, **No shut**, **Power on** (the device boots for its boot time, then starts afresh). A shut is *Completed* at once and shows *interface down (shut)* until **No shut**; flapping is *In progress* with its cycles until they are done or stopped. Adjacencies form again with their full handshake.',
      'Each event of Network events shows its state as an icon and a word: *Queued* (accepted, nothing sent yet, e.g. a DHCP client waiting for its lease), *In progress*, *Paused* (a stream while the simulation is paused), *Completed* (finished; how it went is its outcome, not its state), *Failed* (the simulation refused it, or none of its messages could be sent), *Stopped* or *Cancelled* (stopped before anything was sent). A send shows *sent of requested* as a bar and its outcome: answered, failed, pending (never counted as failed), and for a broadcast *unanswered (receipt unknown)*. The success rate is shown only where it means something: unicast (an answer), multicast (received by at least one member); a broadcast without an answer may still have arrived. **Details** has the basis, the messages and **Inspect the first message**. Finished events stay (up to 50); **Clear finished** removes them; exiting the simulation discards them all.',
    ],
    figures: [['device-state', 'Every device’s status during a simulation: lab-h Powered off (a red LED and frame, a dotted outline), lab-sw2 Booting after Power on (blue, dashed), the others Operational (a green LED); each indicator’s tooltip says the state with its time.']],
  },
  {
    id: 'trace',
    title: 'Trace a path and check a communication',
    steps: [
      'Press `T`, choose **Analyze → Trace path…**, or right-click a device and choose **Trace path to…** (the device is the source). **From** and **To** search the model as you type — devices, interfaces, exact addresses, applications (`hmi/poll`), services (`ntp1/ntp`) and host names; a device’s label is as good as its id when only one device has it — and say how each binds: an **exact address**, an **interface’s effective address**, an **application’s configured peer** (a client application with **To** empty) or a **host name resolved when sent**. **Service** (tcp/443, udp/53, icmp) comes from the application or service when there is one. **Source port** (TCP and UDP, optional) is the client’s: a rule by source port is decided only with it, on the way there and back. Trace path takes a source translation on the way to keep it; real NATs (PAT, carrier-grade NAT) often change it, so “permitted” by a source-port rule behind one holds only if that NAT keeps the port. **Advanced options**: the **VRF**, the **Family** (**Automatic family**: the ends’ own, one family evaluated) and the return direction’s hops. The way back is always checked: when the answer can’t return, the result says so (*Reaches hmi, but hmi has no route back*). **Trace path** (or `Enter`) asks.',
      '`Shift+D` (command palette: **Diagnose selected communication**) asks about the selection at once: a device’s one client application (to its peer or broker), a device or interface as the source, or a relation between its ends. A device with several client applications asks which first; a new question keeps nothing of the one before it.',
      'The **Answer** comes once — **Established**, **Blocked**, **Not completed — cause not established**, **Waiting**, **In progress**, **Recovered**, **Partial**, **Cancelled** or **Not established** — with what was evaluated. When the path stops, **What to do** names the setting that decides it, and **Open in Edit** leaves Analyze and opens that part of the object’s form; nothing is changed for you. Then the next steps, **What is established** layer by layer (addresses, name resolution, network path, policy, destination listener), the **Main blocker or limitation** (each cause once, with its messages), the **Runtime observation** when one is attached, and the paths, the path MTU and the evidence chain. **Runtime limitation** is what static analysis never establishes (a session, an application’s answer), not a failed layer.',
      'The evidence shown first is an established blocker, else what needs attention, else the main path. **Evidence** beside a layer or a blocker, **Why?** beside a hop (the lookup, the route that won and why, the alternatives, the layer-2 way, the policy, the tunnel, where it stops) and a policy link (the rules as diagnosed, the deciding one marked) show it on the right; a packet, message or event opens in the packet inspector. A record no longer kept, or of an earlier simulation, is said unavailable.',
      'Next steps: **Inspect deciding rule**, **Inspect limiting interface**, **Prepare modeled test** (Network events filled in with the same communication; nothing is sent until you press Send), **Compare matching observation** (the newest recorded run of exactly this communication — a client application’s own run, never a send prepared like it; an MQTT client’s own publications), **Prepare MTU test**, and **Use in experiment…**.',
      'The path is marked in the diagram (alternatives dashed, the return path dotted). **Copy as text** and **Save as text** carry the question, the answer, its evidence, the context, the version and the model’s fingerprint. **Clear** or `Esc` in the diagram removes the path; the result stays for when you come back.',
    ],
    notes: [
      'Computed from the model’s routes, adjacencies, policies (the communication matrices, a Security gateway’s), VPN tunnels, paired ports and listeners: an approximation, not a simulation of the protocols. A listener establishes a consistent configuration, not that the application answers; an MTU the model does not write is never taken as known. Guests leave their host by their virtual switch’s uplink (or a passthrough port); container bridges translate addresses (**SNAT**, **DNAT**). Nothing in the model changes.',
    ],
    figures: [['trace', 'Communication from the Munich branch to the syslog server: the answer and what is established at the bottom, a hop’s decision evidence on the right, both equal-cost paths in the diagram.']],
  },
  {
    id: 'addressing',
    title: 'See the addressing',
    steps: [
      'Choose **Analyze → Addressing** (or press `I`): the bottom of the Analyze view. It lists the networks of each VRF, the default table first, each under the network that contains it: **prefix**, **VLAN**, **name**, **gateway or VIP**, **hosts** in use, how much is **allocated** (configured, reserved, acquired, DHCP pool, nested networks: each address counted once), the **next unallocated** address and the ranges **unallocated in model**. While a simulation runs it reads a snapshot: the addresses DHCP, SLAAC and DHCPv6 gave are listed as acquired.',
      'Each network is **collapsed** until you open it: click anywhere on its row (a chevron ▸ / ▾ in front of its name shows it; `Enter` or `Space` on the focused row does the same). Open, it lists **every host with its address**: device, interface, address, how it is assigned (configured, DHCP, automatic) and its DNS name, and the DHCP pools. **Expand all networks** and **Collapse all networks** do it for every row.',
      'Filter by words, and choose what to show: **All networks**, **Conflicts** (an address used twice in one scope — confirmed where the model puts the owners in one scope, possible where a scope is not known — and the reuse the model separates, which is legitimate), **Overlaps**, or **Outside declared networks**. **Copy CSV** and **Save CSV** give the table with its allocation and context. In a CSV, a text cell that starts with `=`, `+`, `-`, `@` or a tab begins with an apostrophe (`\'`), so that a spreadsheet shows it as text and never runs it as a formula; counts stay numbers.',
    ],
    notes: [
      'Unallocated in the model is not free in the real network: an address outside NetAtlas may still be in use. When you add an address in the Edit tab, **Next free address** offers the lowest address unallocated in the model of a network of the interface’s VRF (never in a DHCP pool or reserved).',
    ],
    figures: [['addressing', 'Addressing of a model with many kinds of address: the networks with nested prefixes, gateways and VIPs and their allocation, and one network opened to its hosts.']],
  },
  {
    id: 'connect',
    title: 'Create connections',
    steps: [
      '**Right-click** an interface in the diagram, or a device and choose **Connect from here** (from the keyboard: select the device, press `Shift+F10` or the Menu key). The endpoints it can be connected to are marked green; the others fade.',
      '**Click** a second, marked endpoint. A new link (physical view) or relation (logical view) opens in the Edit tab with both ends filled in.',
      'A cable to a whole device gets a new port there: **Create a port on each end** is ticked and names them. Clear it to leave the ends without ports; at a router, a server or an endpoint such a cable carries nothing. A cloud has no ports: the cable ends at the cloud itself.',
      'Fill in what is required, such as a relation\'s protocol, and press **Create physical link** / **Create relation**. **Cancel** or `Esc` discards it.',
    ],
    notes: ['From the keyboard: select a device or an interface, press `C`, pick the second endpoint in the bar over the diagram and press `Enter`.', 'Connecting works in the Edit workspace only.'],
    figures: [['connect', 'A connection being drawn in the physical view: compatible ports are marked green.']],
  },
  {
    id: 'arrange',
    title: 'Use Auto-arrange',
    steps: [
      '**Auto-arrange** in the toolbar (in a narrower window, the **Arrange** menu) lays out the whole model in the view on screen, in one of three ways. The other view is not changed.',
      '**Default** (`A`) is the balanced layout every model starts with: devices in rows by tier, groups placed by their cabling, each row ordered to keep cables short and uncrossed. A cable that has to go around a device takes the side that crosses no other cable when there is one.',
      '**Compact** packs the same rows tighter: less empty space inside and between groups, long rows of leaf devices (the clients under a switch) folded onto a second line, and unconnected groups side by side. Nothing is made smaller and nothing overlaps; where Default is already tight, Compact gives the same positions.',
      '**Structured** puts devices on a grid in rows and columns, each aligned with what it is connected to, and draws every cable and relation with horizontal and vertical lines and right-angle bends only. Lines that share a corridor run side by side, never on top of each other.',
      'The option the view is arranged with is highlighted. If you moved objects by hand, NetAtlas asks before replacing their positions; `Ctrl+Z` undoes the arrangement (positions and line style together).',
      'Drag a device or network to move it. Its position is saved in the model, except in a filtered view. After **Structured**, a moved object’s lines are routed again, still at right angles, and nothing else is rearranged. **Default** or **Compact** brings back the standard lines.',
      'To move several at once, select them: `Shift`+click (or `Ctrl`+click, `Cmd`+click on a Mac) adds a device, network or bus to the selection and takes it out again; `Shift`+drag on the background draws a rectangle and selects every one that lies wholly in it (`Shift`+`Ctrl`+drag adds them to the selection). A guest selects the machine it runs on. The Edit tab then lists them (click one to edit it alone); `Esc` or a click on the background selects none.',
      'Drag one of the selected objects and they all move by the same distance. With a selection, the arrow keys move it by 10 (`Shift`: 50) while the diagram has the keyboard and no ring is shown; without one they pan. (With the ring they go from object to object, and `Ctrl` + an arrow key moves: see *Navigate the Physical and Logical views*.) A drag, or a burst of arrow presses, is one undo step. In a filtered view the new positions are temporary, as for one object.',
      'Drag a group’s frame by its title or its edge to move the group: every device in it and in the groups inside it moves along, in one undo step. Further inside the frame a drag pans as before, and a click selects the group.',
      'Focus, Diagnose, Connect and the other commands for “the selection” need one object: with several selected they say so.',
    ],
    notes: ['Some cabling (two spines to four leaves, a ring) can’t be drawn without crossings in any of the three.'],
    figures: [
      ['toolbar-groups', 'The View, Auto-arrange and Filters groups of the toolbar.'],
      ['arrange-structured', 'The private house arranged with Structured: rows and columns, every line horizontal or vertical.'],
    ],
  },
  {
    id: 'model-link',
    title: 'Share a model as a link',
    intro: 'A link can carry a whole model, so that one click opens NetAtlas with it. The model is inside the link itself, after the `#`: nothing is uploaded and no server is involved.',
    steps: [
      '**File → Copy link to this model** copies the link. Send it, bookmark it or put it in a document. Opening it starts NetAtlas with the model, in the view you had.',
      'The link carries the model **as it is now**, with unsaved changes. The message says so when there are any.',
      'Where the browser does not allow copying (some browsers refuse it for a page opened from a file), a small window shows the link, selected, to copy by hand with `Ctrl+C`.',
      'The model that a link opens has no file: **Save model as…** asks where to write it.',
      '**File → Copy view-only link** makes the same link with `&mode=view` (an example link takes it too: `#example=<file>&mode=view`). It opens the model **view only**: a “View only” marker in the header, and every change refused with the reason: the Inspector and the YAML text, adding, deleting, renaming, undo, Auto-arrange, dragging a device or a port, and Save. You can still switch views, filter, search, focus, zoom and select (the form is read-only), use Analyze, Trace path and the simulation, export, and copy a link.',
      '**File → Allow editing** (or the marker’s button) leaves view-only mode. Opening another model, or a link without `mode=view`, ends it too. **Copy link to this model** in a view-only window copies a normal link that opens for editing (its message says so); **Copy view-only link** keeps the mode.',
    ],
    notes: [
      'The whole model, comments included, is in the link. It stays in the browser history (and in a synced history, on your other devices) and wherever the link is pasted: share it only as you would share the model.',
      'View only is a convenience for showing a model, not protection: anyone can remove `&mode=view` from the address or choose **Allow editing**, and the whole model is in the link. To share a model that can’t be edited, share an export (the diagrams, the design report as HTML or PDF). Nothing you share stays secret: an export, too, carries most of the model (addresses, VLANs, ids).',
      'A link from someone else is like a file from them: open it only from people you trust. The model can hold documentation links that lead anywhere, and nothing in it is checked beyond what opening a file checks.',
      'The link keeps the address of the page without any `?…` part: a token or a signature in the page’s address does not travel in the link. If the page needs one, add it by hand.',
      'Pasting a link into the address bar of a tab that already shows NetAtlas opens it there, asking first when the model has unsaved changes. The address bar names a linked model only while it is open: opening another model or closing it takes the link out, so a reload then starts empty.',
      'A link is long (a compressed model written in letters and digits). Above about 8,000 characters mail and chat tools may cut it, and the message warns you; a saved file is safer for a large model. A model over 2 MiB cannot be made into a link, and a link that opens to more than 2 MiB is refused.',
      'The start of the link is the address of the NetAtlas page that made it. Made from a file on your computer, it points to that file on your computer: another person needs the same `netatlas.html` at the same place, or you replace the start of the link with the address of their copy (everything from `#model=` on stays). A link that was cut or changed on its way opens nothing and says so.',
      'A link cannot name a file on your disk: a page opened from a file may not read other files, in any browser, and NetAtlas loads nothing from outside.',
      'To open a YAML file that lies on a web server, put the separate redirecter `tools/netatlas-open.html` (from the NetAtlas repository) next to `netatlas.html` and open `netatlas-open.html?model=<file>.yaml`: it reads the file from the same server and opens it here as such a link, view only unless you add `&mode=edit`. The address always opens the file as it is now. Without `model` it shows a page to choose a model from a `models.json` list, the view and the mode.',
    ],
  },
  {
    id: 'port-sides',
    title: 'Choose where ports sit',
    steps: [
      'By default every port sits on the edge of its device that faces the device at the other end of its cable. You can limit a device to some edges, or put one port on an edge of its own.',
      'With the mouse: drag a port to another edge of its device in the Physical view, or to the other side of its box in the Logical view. While you drag, the edges are marked and the nearest is highlighted; `Esc` cancels. Dropping saves the port’s side in the model (one undo step); dropping it where NetAtlas would put it anyway removes the setting. A cable end that names no interface can’t be placed: name its interface first.',
      'In the Edit tab: a device’s group is in **Identity**, in its **Hostname, group, notes, link** line, and the folded **Port placement** section at the top of **Interfaces & VLANs** (its summary names the tier and the edges) has the **Tier**, **Ports on** (tick the edges its ports may use; at least one stays) and **Logical view: own port on**. **Right-click** a device in the diagram for the same choice: the menu has **Ports on** with the four edges (in the Logical view **Own port on**), stays open while you untick two, and its **Edit…** opens that section. A menu from the keyboard: select the device, then `Shift+F10` or the Menu key. An interface has **Side in the physical view** and **Side in the logical view**, each with *Automatic*. With a port selected these fields are the keyboard path: dragging needs the mouse.',
      'In the model file, `port_sides: [left, right]` on a device keeps its ports in the Physical view on those edges. Each port then takes the allowed edge that faces its cable best.',
      '`side: top` (or `bottom`, `left`, `right`) on an interface puts that port on that edge in the Physical view, even outside `port_sides`. On an aggregate it places the member ports. Opaque ports take `side` too.',
      'The Logical view has ports only on the left and right of a box: `logical_side: left` or `right` on an interface fixes the side of the port beside its row, and on a device the side of its own port. Pinning a port in one view never moves it in the other.',
    ],
    notes: [
      'The keys only place ports; nothing else reads them. A wrong value (`side: middle`, an empty `port_sides`, `logical_side: top`) is a warning, and the port is then placed automatically. A port pinned away from its cable is drawn with its cable going around the device.',
    ],
  },
];

const SHORTCUTS: Array<[string, string]> = [
  ['P / L', 'Physical / Logical view (also 1 / 2)'],
  ['/', 'Find in diagram'],
  ['Ctrl+S / Ctrl+Shift+S', 'Save model / Save model as'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
  ['C', 'Connect the selected object'],
  ['Shift+F10 / Menu', 'The menu of the device or cable with the ring, else of the selected one. A device: Connect from here, Device view…, Ports on…, Edit…'],
  ['V', 'Device view of the selected device: it and its neighbours, in a pop-up'],
  ['I', 'Analyze → Addressing'],
  ['Ctrl+K', 'Command palette (Cmd+K on a Mac)'],
  ['Shift+F', 'Focus on the selection, in the Focus window (Esc in the diagram exits)'],
  ['Shift+A', 'Analyze → Open Analyze: the one view (switches, what breaks, weak spots, addressing)'],
  ['Space / Shift+Space', 'In Analyze: turn the selected device or cable off or on / turn all back on (a what-if only)'],
  ['T', 'Analyze → Trace path… (Esc in the diagram removes the path)'],
  ['Shift+D', 'Diagnose selected communication: the question from the selection, checked at once in the path trace'],
  ['F6 / Shift+F6', 'The next / previous part: toolbar, left panel, diagram, right panel, bottom panel, tool window'],
  ['Ctrl+K → enable', 'Enable a protocol on the selected device'],
  ['A', 'Auto-arrange: Default'],
  ['+ / − / 0', 'Zoom in / out / fit (also F)'],
  ['Shift+click / Ctrl+click', 'Add an object to the selection, or take it out (several are moved together)'],
  ['Shift+drag', 'Select the objects in a rectangle (Shift+Ctrl+drag: add them)'],
  ['Arrow keys', 'In the diagram, with the ring: go to the nearest object in that direction. Without it: pan; with objects selected, move them by 10 (Shift: 50)'],
  ['Tab or F6, Enter, Home / End', 'In the diagram: show the ring on an object (Home / End: the first / last)'],
  ['Page Down / Page Up', 'With the ring: the next / previous object, from top to bottom'],
  ['Enter / Space', 'With the ring: as a click on the object (Shift: add it to the selection)'],
  ['Ctrl+arrow keys', 'With the ring: move the object by 10 (with Shift by 50)'],
  ['Esc', 'Take the ring in the diagram away, clear the selection, cancel, close a tool window; in Analyze: let the evidence go; in the diagram: end a path or focus, then leave Analyze or Experiments; in a simulation: pause it, and pressed again, exit it'],
];

/** "**bold** and `key`" as text nodes, <b> and <kbd> elements. */
function rich(doc: Document, text: string): Array<Node | string> {
  const out: Array<Node | string> = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*/g;
  let at = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(m[1] !== undefined ? el(doc, 'b', {}, [m[1]]) : m[2] !== undefined ? el(doc, 'kbd', {}, [m[2]]) : el(doc, 'i', {}, [m[3]]));
    at = re.lastIndex;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

function figure(doc: Document, name: string, caption: string): HTMLElement | null {
  const img = MANUAL_IMAGES[name];
  if (!img) return null;
  return el(doc, 'figure', { class: 'man-fig' }, [
    el(doc, 'img', { src: img.src, width: String(img.width), height: String(img.height), alt: caption, loading: 'lazy', decoding: 'async' }),
    el(doc, 'figcaption', {}, [caption]),
  ]);
}

const SUPPORT_TITLE = 'What NetAtlas models';

/**
 * The support catalog (model/support-catalog.ts) as a section: what each
 * static analysis evaluates, and each protocol's, service's and application
 * profile's level, what it does and what it leaves out — the same
 * statements as the ⓘ notes and docs/SUPPORT.md.
 */
function supportSection(doc: Document): HTMLElement {
  const sec = el(doc, 'section', { class: 'man-sec', id: 'man-support', 'aria-labelledby': 'man-h-support' });
  sec.appendChild(el(doc, 'h3', { id: 'man-h-support', tabindex: '-1' }, [SUPPORT_TITLE]));
  sec.appendChild(el(doc, 'p', {}, ['Each protocol, service and application profile says what the simulation does for it, at one of three levels: **Diagram only**, **Configuration and validation**, **Modeled behavior** (within the stated limits; never “full support”). The static analyses evaluate the configured model or a snapshot and send nothing. The same statements are shown by the ⓘ notes in the editor and in Start simulation.'].flatMap((t) => rich(doc, t))));
  const table = (rows: Array<[string, string, string, string]>, withLevel: boolean): HTMLElement =>
    el(doc, 'table', { class: 'man-support' }, [
      el(doc, 'thead', {}, [el(doc, 'tr', {}, (withLevel ? ['Name', 'Level', 'Implemented', 'Not modeled'] : ['Analysis', 'Evaluates', 'Does not establish']).map((h) => el(doc, 'th', { scope: 'col' }, [h])))]),
      el(doc, 'tbody', {}, rows.map((r) => el(doc, 'tr', {}, [el(doc, 'th', { scope: 'row' }, [r[0]])].concat((withLevel ? [r[1], r[2], r[3]] : [r[2], r[3]]).map((c) => el(doc, 'td', {}, [c])))))),
    ]);
  const group = (title: string, body: HTMLElement): HTMLElement => el(doc, 'details', { class: 'man-support-area' }, [el(doc, 'summary', {}, [title]), body]);
  sec.appendChild(group('Analysis (Analyze, Trace path, the design report)', table(ANALYSIS_SUPPORT.map((a) => [a.name, '', a.does, a.not] as [string, string, string, string]), false)));
  const cat = supportCatalog();
  for (const area of supportAreas()) sec.appendChild(group(area, table(cat.filter((e) => e.area === area).map((e) => [e.name, supportLabel(e.support.level), e.support.does, e.support.not] as [string, string, string, string]), true)));
  return sec;
}

/** The manual's topic groups, in reading order: each topic's id belongs to exactly one (test/help-groups.test.mjs). */
export const MANUAL_GROUPS: Array<{ title: string; ids: string[] }> = [
  { title: 'Basics', ids: ['first-network', 'open', 'save', 'model-link', 'views', 'theme', 'find', 'palette', 'focus', 'helpers'] },
  { title: 'Edit the model', ids: ['edit', 'connect', 'arrange', 'port-sides', 'routes', 'rulesets', 'auto-connections', 'device-settings', 'protocols', 'proxy', 'switches', 'checks'] },
  { title: 'Model format', ids: ['services', 'services-wifi', 'applications', 'ipv6', 'virtualization', 'device-model', 'interconnects', 'equipment', 'gnss', 'vpn-gateway', 'separation'] },
  { title: 'Analyze', ids: ['windows', 'saved-views', 'model-compare', 'experiments', 'trace', 'results', 'addressing'] },
  { title: 'Simulate', ids: ['simulate', 'sim-layout', 'sim-pacing', 'sim-senders', 'sim-device', 'sim-tables', 'sim-test', 'sim-dhcp-dns', 'pppoe', 'sim-virtual', 'sim-multicast', 'sim-apps', 'sim-time', 'sim-broadcast', 'sim-fail'] },
];

/** The ids of every topic of the manual (the sections of MANUAL), for tests. */
export function manualTopicIds(): string[] {
  return MANUAL.map((s) => s.id);
}

/** The chapter that explains a workspace: its Help link opens the manual there. */
export const WORKSPACE_TOPIC: Record<string, string> = { analyze: 'windows', experiments: 'experiments', simulate: 'simulate' };

/**
 * The body of Help → User Manual: a list of the sections (buttons that
 * scroll to them, so the page's address never changes) and the sections.
 */
export function manualBody(doc: Document): HTMLElement {
  const wrap = el(doc, 'div', { class: 'manual', tabindex: '0', role: 'region', 'aria-label': 'User manual' });
  wrap.appendChild(el(doc, 'p', { class: 'man-lead' }, ['NetAtlas draws and edits network architecture diagrams from a YAML model, entirely in this browser window. These are the basic tasks.']));
  const toc = el(doc, 'nav', { class: 'man-toc', 'aria-label': 'Sections of the manual' });
  const filter = el(doc, 'input', { type: 'search', class: 'man-filter', 'aria-label': 'Filter topics', placeholder: 'Filter topics…', autocomplete: 'off' }) as HTMLInputElement;
  const count = el(doc, 'span', { class: 'sr-only', role: 'status' });
  toc.appendChild(el(doc, 'div', { class: 'man-filter-row' }, [filter, count]));
  const byId = new Map<string, Section>(MANUAL.map((s) => [s.id, s] as [string, Section]));
  const extra: Array<{ title: string; items: Array<{ id: string; title: string }> }> = [{ title: 'Reference', items: [{ id: 'support', title: SUPPORT_TITLE }, { id: 'keys', title: 'Keyboard shortcuts' }] }];
  const groups = MANUAL_GROUPS.map((g) => ({ title: g.title, items: g.ids.map((id) => byId.get(id)).filter((x): x is Section => !!x) as Array<{ id: string; title: string }> })).concat(extra);
  const groupEls: Array<{ box: HTMLElement; rows: Array<{ li: HTMLElement; text: string }> }> = [];
  for (const g of groups) {
    const heading = el(doc, 'h4', { class: 'man-group' }, [g.title]);
    const list = el(doc, 'ul', { class: 'man-list', 'aria-label': g.title });
    const rows: Array<{ li: HTMLElement; text: string }> = [];
    for (const s of g.items) {
      const b = el(doc, 'button', { type: 'button', class: 'man-link', 'data-man-goto': 'man-' + s.id }, [s.title]);
      const li = el(doc, 'li', {}, [b]);
      list.appendChild(li);
      rows.push({ li, text: s.title.toLowerCase() });
    }
    const box = el(doc, 'div', { class: 'man-group-box' }, [heading, list]);
    toc.appendChild(box);
    groupEls.push({ box, rows });
  }
  filter.addEventListener('input', () => {
    const q = filter.value.trim().toLowerCase();
    let shown = 0;
    for (const g of groupEls) {
      let any = false;
      for (const r of g.rows) {
        const hit = !q || r.text.indexOf(q) >= 0;
        r.li.hidden = !hit;
        if (hit) {
          any = true;
          shown++;
        }
      }
      g.box.hidden = !any;
    }
    count.textContent = q ? `${shown} ${shown === 1 ? 'topic' : 'topics'}` : '';
  });
  wrap.appendChild(toc);
  const ordered = ([] as Section[]).concat(...MANUAL_GROUPS.map((g) => g.ids.map((id) => byId.get(id)).filter((x): x is Section => !!x)));
  for (const s of ordered) {
    const sec = el(doc, 'section', { class: 'man-sec', id: 'man-' + s.id, 'aria-labelledby': 'man-h-' + s.id });
    sec.appendChild(el(doc, 'h3', { id: 'man-h-' + s.id, tabindex: '-1' }, [s.title]));
    if (s.intro) sec.appendChild(el(doc, 'p', {}, rich(doc, s.intro)));
    if (s.steps) sec.appendChild(el(doc, 'ol', { class: 'man-steps' }, s.steps.map((t) => el(doc, 'li', {}, rich(doc, t)))));
    for (const n of s.notes || []) sec.appendChild(el(doc, 'p', { class: 'man-note' }, rich(doc, n)));
    const figs = (s.figures || []).map(([name, cap]) => figure(doc, name, cap)).filter((f): f is HTMLElement => !!f);
    if (figs.length) sec.appendChild(el(doc, 'div', { class: 'man-figs' + (figs.length > 1 ? ' two' : '') }, figs));
    wrap.appendChild(sec);
  }
  wrap.appendChild(supportSection(doc));
  const keys = el(doc, 'section', { class: 'man-sec', id: 'man-keys', 'aria-labelledby': 'man-h-keys' });
  keys.appendChild(el(doc, 'h3', { id: 'man-h-keys', tabindex: '-1' }, ['Keyboard shortcuts']));
  keys.appendChild(el(doc, 'p', { class: 'man-note' }, ['They work while the focus is not in a text field.']));
  keys.appendChild(el(doc, 'p', { class: 'man-note' }, ['With the mouse: drag the background to pan, turn the wheel to zoom, drag an object to move it, click to select, right-click to connect (on a device: a menu with Connect from here, Device view…, Ports on… and Edit…). A small card, **Mouse & keyboard**, under the right panel repeats this; it stays folded until you open it.'].flatMap((t) => rich(doc, t))));
  keys.appendChild(
    el(doc, 'table', { class: 'man-keys' }, [
      el(
        doc,
        'tbody',
        {},
        SHORTCUTS.map(([k, what]) => el(doc, 'tr', {}, [el(doc, 'th', { scope: 'row' }, k.split(' / ').flatMap((x, i) => (i ? [' / ', el(doc, 'kbd', {}, [x])] : [el(doc, 'kbd', {}, [x])]))), el(doc, 'td', {}, [what])])),
      ),
    ]),
  );
  wrap.appendChild(keys);
  wrap.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-man-goto]');
    if (!b) return;
    const target = doc.getElementById(b.getAttribute('data-man-goto') || '');
    const h = target ? (target.querySelector('h3') as HTMLElement | null) : null;
    if (!target || !h) return;
    target.scrollIntoView({ block: 'start' });
    h.focus({ preventScroll: true });
  });
  return wrap;
}

/** The SPDX identifier and name of the license (as in package.json and LICENSE). */
export const LICENSE_ID = 'Apache-2.0';
export const LICENSE_NAME = 'Apache License, Version 2.0';

/** The body of Help → License: the license named, and its full text (embedded) one click away. */
export function licenseBody(doc: Document): HTMLElement {
  const text = el(doc, 'pre', { class: 'license-text', tabindex: '0', 'aria-label': 'Full text of the ' + LICENSE_NAME }, [LICENSE_TEXT]);
  return el(doc, 'div', { class: 'license' }, [
    el(doc, 'p', {}, ['NetAtlas is licensed under the ', el(doc, 'b', {}, [LICENSE_NAME]), ` (SPDX: ${LICENSE_ID}).`]),
    el(doc, 'p', {}, ['You may use, copy, modify and distribute it under the terms of that license. It is distributed on an “AS IS” basis, without warranties or conditions of any kind.']),
    el(doc, 'details', { class: 'license-full' }, [
      el(doc, 'summary', {}, ['Full license text']),
      el(doc, 'p', { class: 'muted small' }, ['Included in this file, so it is available offline. It is the LICENSE file of the NetAtlas source.']),
      text,
    ]),
  ]);
}

/** The body of Help → About NetAtlas: what the page is, its version and format, and where the model stays. */
export function aboutBody(doc: Document, version: string): HTMLElement {
  const row = (k: string, v: Array<Node | string>): HTMLElement => el(doc, 'div', {}, [el(doc, 'dt', {}, [k]), el(doc, 'dd', {}, v)]);
  return el(doc, 'div', { class: 'about' }, [
    el(doc, 'p', {}, ['NetAtlas is an offline network-architecture workbench: one HTML file that draws, checks and simulates the network a YAML model describes.']),
    el(doc, 'dl', { class: 'about-list' }, [
      row('Version', [version || 'not stated in this build']),
      row('Model format', ['netatlas: 1 (independent of the version)']),
      row('License', [LICENSE_NAME]),
      row('Your data', ['Models are read and written on this computer. This page loads nothing and sends nothing.']),
    ]),
  ]);
}
