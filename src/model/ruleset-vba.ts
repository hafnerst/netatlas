/**
 * The VBA module of the ruleset spreadsheets (.xlsm): the same cell rules as the web app, in VBA, so that Excel
 * marks an invalid cell with a warning fill and a note holding the short explanation.
 *
 * `vbaModuleSource(kind)` generates ONE standard module (`NetAtlasChecks`, CRLF, ASCII) for the sheet named like
 * the ruleset (`communication_matrix` or `nat_rules`). Everything that is a fact of the contract comes from
 * model/ruleset.ts: the column ids, which columns warn when empty, which fields the evaluation reads, the closed
 * lists of the enumerated columns, what each field expects (the legend), the sizes. The grammar (CIDR or ANY, port
 * list or range, one IPv4, one port, ICMP options, the blank rules, applicability, case-insensitive enumerations)
 * is a port of the cell parsers of ruleset.ts, with the same messages: `NA_Check` returns "" for a good cell and
 * "W|<message>" or "E|<message>" otherwise, and the message is the one `rowProblems` writes.
 *
 * Entry points (Public):
 *   NetAtlasCheckRange(ByVal target As Range)  checks the rows the changed cells are in (called by the sheet's
 *                                              Worksheet_Change, which the exporter writes);
 *   NetAtlasCheckAll()                         checks the whole sheet and says how many cells need attention.
 * Columns are found by their header text (never by position) in the header row: the first of rows 1 to 5
 * with three column ids, so a band row above it is fine; data starts in the row below. The `netatlas-id`
 * column (a header starting with "netatlas-id") is never changed or required: only a malformed value gets a warning;
 * so does a plain "id" column (the editor's header, an import tolerance) whose cell is no row id of the ruleset.
 *
 * Safety: the module declares no API, starts no program, opens no file and no network connection, and reads and
 * writes only the cells of its own sheet (fill and note). The pure part (between the "pure rules" markers) uses
 * only strings, numbers and arrays, so that a test can run it as JavaScript against the shared vectors
 * (test/fixtures/ruleset-vectors.json): the VBA that runs in Excel is the VBA that was tested.
 *
 * `vbaSelfCheckSource(kind, vectors)` is a second, optional module for the one manual check in Excel: it runs the
 * same vectors inside Excel. It is not part of the shipped workbook.
 * Pure, DOM-free.
 */
import { ICMPV6_SHARED_CODES, ICMP_TYPES } from './icmp-types';
import { COLUMNS, CELL_MAX, ID_ALIAS, ID_PREFIX, RULESET_NAME, NAT_P_TYPES, NAT_TYPES, PORT_LIST_MAX, PORT_P_TYPES, P_TYPES, RulesetKind } from './ruleset';

/** The markers around the pure part of the module (the test runs what is between them). */
export const VBA_PURE_BEGIN = "' ==== pure rules begin ====";
export const VBA_PURE_END = "' ==== pure rules end ====";

/** A VBA string literal for any text: ASCII as it is, everything else by ChrW, long runs by String. */
export function vbaString(s: string): string {
  const parts: string[] = [];
  let cur = '';
  const flush = (): void => {
    if (cur !== '') parts.push('"' + cur + '"');
    cur = '';
  };
  let i = 0;
  while (i < s.length) {
    const code = s.charCodeAt(i);
    let run = 1;
    while (i + run < s.length && s.charCodeAt(i + run) === code) run++;
    if (run >= 32 && code >= 32 && code <= 126) {
      flush();
      parts.push(`String(${run}, ${code === 34 ? 'Chr(34)' : '"' + String.fromCharCode(code) + '"'})`);
      i += run;
      continue;
    }
    if (code >= 32 && code <= 126) cur += code === 34 ? '""' : s.charAt(i);
    else {
      flush();
      parts.push(`ChrW(${code})`);
    }
    i++;
  }
  flush();
  return parts.length ? parts.join(' & ') : '""';
}

const list = (values: readonly string[]): string => '|' + values.join('|') + '|';

/** What a column expects, for the cell note: a legend "as <field>" is that field's own text. */
export function legendValues(cols: readonly { id: string; legend: { values: string } }[], c: { legend: { values: string } }): string {
  let v = c.legend.values;
  for (let i = 0; i < 3; i++) {
    const m = /^as ([\w-]+)$/.exec(v);
    const t = m ? cols.find((x) => x.id === m[1]) : undefined;
    if (!t) break;
    v = t.legend.values;
  }
  return v;
}

/** The pure rules: the cell grammar of ruleset.ts in VBA, with the column table of one ruleset. */
function pureRules(kind: RulesetKind): string[] {
  const nat = kind === 'nat_rules';
  const cols = COLUMNS[kind];
  const spec: string[] = [];
  for (const c of cols) {
    const fields = [c.kind, c.empty, c.matching ? '1' : '0', legendValues(cols, c), c.values ? list(c.values) : ''];
    if (fields.some((f) => f.indexOf('~') >= 0)) throw new Error('ruleset-vba: "~" in the legend of ' + c.id);
    spec.push(`        Case ${vbaString(c.id)}`, `            NA_Spec = ${fields.map(vbaString).join(' & "~" & ')}`);
  }
  const portTypes = list(PORT_P_TYPES);
  // the ICMP types and their codes (model/icmp-types.ts): "name~|0|1|", and the ICMPv6 codes a shared number also takes
  const icmpTable = ICMP_TYPES.map((t) => `        Case ${vbaString(String(t.type))}\r\n            NA_IcmpType = ${vbaString(t.name + '~' + list(t.codes.map((c) => String(c.code))))}`.split('\r\n')).reduce((a, b) => a.concat(b), [] as string[]);
  const icmpV6 = Object.keys(ICMPV6_SHARED_CODES).map((t) => `    If t = ${vbaString(t)} And CLng(c) <= ${ICMPV6_SHARED_CODES[Number(t)]} Then\r\n        Exit Function\r\n    End If`.split('\r\n')).reduce((a, b) => a.concat(b), [] as string[]);
  const applies = nat
    ? [
        '    NA_Applies = True',
        '    If colId = "nat-port" Or colId = "translation-port" Then',
        '        NA_Applies = (t <> "SNAT" And t <> "NO_NAT" And NA_EnumVal(' + vbaString(list(NAT_P_TYPES)) + ', ptype) <> "ANY")',
        '    End If',
      ]
    : [
        '    NA_Applies = True',
        '    If colId = "p-option-type" Then',
        '        NA_Applies = (p = "ICMP" Or p = "IPV6")',
        '    End If',
        '    If colId = "p-option-code" Then',
        '        NA_Applies = (p = "ICMP")',
        '        If p = "IPV6" Then',
        '            NA_Applies = (NA_CellText(optype) = "43")',
        '        End If',
        '    End If',
        '    If colId = "s-port" Or colId = "d-port" Then',
        '        NA_Applies = (p = "")',
        `        If InStr(${vbaString(portTypes)}, "|" & p & "|") > 0 Then`,
        '            NA_Applies = True',
        '        End If',
        '    End If',
      ];
  return `${VBA_PURE_BEGIN}
Private Const NA_KIND As String = ${vbaString(kind)}
Private Const NA_CELL_MAX As Long = ${CELL_MAX}
Private Const NA_PORT_LIST_MAX As Long = ${PORT_LIST_MAX}
Private Const NA_ID_PREFIX As String = ${vbaString(ID_PREFIX[kind])}

' The code of one character (0 to 65535).
Public Function NA_Code(ByVal c As String) As Long
    Dim v As Long
    v = AscW(c)
    If v < 0 Then
        v = v + 65536
    End If
    NA_Code = v
End Function

' A cell trimmed of white space (codes up to 32) at both ends.
Public Function NA_CellText(ByVal s As String) As String
    Dim a As Long
    Dim b As Long
    a = 1
    b = Len(s)
    Do While a <= b
        If NA_Code(Mid(s, a, 1)) > 32 Then
            Exit Do
        End If
        a = a + 1
    Loop
    Do While b >= a
        If NA_Code(Mid(s, b, 1)) > 32 Then
            Exit Do
        End If
        b = b - 1
    Loop
    NA_CellText = Mid(s, a, b - a + 1)
End Function

Public Function NA_IsEmpty(ByVal s As String) As Boolean
    Dim i As Long
    NA_IsEmpty = True
    For i = 1 To Len(s)
        If NA_Code(Mid(s, i, 1)) > 32 Then
            NA_IsEmpty = False
            Exit Function
        End If
    Next i
End Function

' ASCII upper case (the contract's values are ASCII).
Public Function NA_Up(ByVal s As String) As String
    Dim i As Long
    Dim c As Long
    Dim r As String
    r = ""
    For i = 1 To Len(s)
        c = NA_Code(Mid(s, i, 1))
        If c >= 97 And c <= 122 Then
            r = r & ChrW(c - 32)
        Else
            r = r & Mid(s, i, 1)
        End If
    Next i
    NA_Up = r
End Function

' ASCII lower case.
Public Function NA_Low(ByVal s As String) As String
    Dim i As Long
    Dim c As Long
    Dim r As String
    r = ""
    For i = 1 To Len(s)
        c = NA_Code(Mid(s, i, 1))
        If c >= 65 And c <= 90 Then
            r = r & ChrW(c + 32)
        Else
            r = r & Mid(s, i, 1)
        End If
    Next i
    NA_Low = r
End Function

Public Function NA_IsAny(ByVal s As String) As Boolean
    NA_IsAny = (NA_Up(NA_CellText(s)) = "ANY")
End Function

' Is the text one or more decimal digits?
Public Function NA_Digits(ByVal s As String) As Boolean
    Dim i As Long
    Dim c As Long
    NA_Digits = False
    If Len(s) = 0 Then
        Exit Function
    End If
    For i = 1 To Len(s)
        c = NA_Code(Mid(s, i, 1))
        If c < 48 Or c > 57 Then
            Exit Function
        End If
    Next i
    NA_Digits = True
End Function

Public Function NA_Pow2(ByVal n As Long) As Long
    Dim i As Long
    Dim r As Long
    r = 1
    For i = 1 To n
        r = r * 2
    Next i
    NA_Pow2 = r
End Function

' The shortened text of a message: 40 characters, then an ellipsis.
Public Function NA_Clip(ByVal s As String, ByVal n As Long) As String
    If Len(s) > n Then
        NA_Clip = Left(s, n) & ChrW(8230)
    Else
        NA_Clip = s
    End If
End Function

' An IPv4 address as its four bytes "a,b,c,d", or "" when it is none (no leading zeros, 0 to 255).
Public Function NA_V4Bytes(ByVal s As String) As String
    Dim p() As String
    Dim i As Long
    Dim t As String
    Dim r As String
    NA_V4Bytes = ""
    p = Split(s, ".")
    If UBound(p) <> 3 Then
        Exit Function
    End If
    r = ""
    For i = 0 To 3
        t = p(i)
        If Len(t) < 1 Or Len(t) > 3 Then
            Exit Function
        End If
        If Not NA_Digits(t) Then
            Exit Function
        End If
        If Len(t) > 1 Then
            If Left(t, 1) = "0" Then
                Exit Function
            End If
        End If
        If CLng(t) > 255 Then
            Exit Function
        End If
        If i > 0 Then
            r = r & ","
        End If
        r = r & CStr(CLng(t))
    Next i
    NA_V4Bytes = r
End Function

' One IPv6 group (1 to 4 hex digits) as its value, or -1.
Public Function NA_HexGroup(ByVal g As String) As Long
    Dim i As Long
    Dim c As Long
    Dim d As Long
    Dim v As Long
    NA_HexGroup = -1
    If Len(g) < 1 Or Len(g) > 4 Then
        Exit Function
    End If
    v = 0
    For i = 1 To Len(g)
        c = NA_Code(Mid(g, i, 1))
        If c >= 48 And c <= 57 Then
            d = c - 48
        ElseIf c >= 65 And c <= 70 Then
            d = c - 55
        ElseIf c >= 97 And c <= 102 Then
            d = c - 87
        Else
            Exit Function
        End If
        v = v * 16 + d
    Next i
    NA_HexGroup = v
End Function

' An IPv6 address as its sixteen bytes, or "" when it is none.
Public Function NA_V6Bytes(ByVal s As String) As String
    Dim i As Long
    Dim c As Long
    Dim v As Long
    Dim lastColon As Long
    Dim tailBytes As String
    Dim str As String
    Dim dbl As Long
    Dim head As String
    Dim tail As String
    Dim hp() As String
    Dim tp() As String
    Dim parts() As String
    Dim tb() As String
    Dim nh As Long
    Dim nt As Long
    Dim missing As Long
    Dim groups(0 To 7) As String
    Dim bt(0 To 15) As Long
    Dim n As Long
    Dim r As String
    NA_V6Bytes = ""
    If Len(s) = 0 Then
        Exit Function
    End If
    For i = 1 To Len(s)
        c = NA_Code(Mid(s, i, 1))
        If Not ((c >= 48 And c <= 57) Or (c >= 65 And c <= 70) Or (c >= 97 And c <= 102) Or c = 58 Or c = 46) Then
            Exit Function
        End If
    Next i
    lastColon = InStrRev(s, ":")
    tailBytes = ""
    str = s
    If InStr(s, ".") > 0 Then
        If lastColon = 0 Then
            Exit Function
        End If
        tailBytes = NA_V4Bytes(Mid(s, lastColon + 1))
        If tailBytes = "" Then
            Exit Function
        End If
        str = Left(s, lastColon) & "0:0"
    End If
    dbl = InStr(str, "::")
    If dbl > 0 Then
        If InStr(dbl + 1, str, "::") > 0 Then
            Exit Function
        End If
        head = Left(str, dbl - 1)
        tail = Mid(str, dbl + 2)
        nh = 0
        nt = 0
        If Len(head) > 0 Then
            hp = Split(head, ":")
            nh = UBound(hp) + 1
        End If
        If Len(tail) > 0 Then
            tp = Split(tail, ":")
            nt = UBound(tp) + 1
        End If
        missing = 8 - nh - nt
        If missing < 1 Then
            Exit Function
        End If
        n = 0
        For i = 0 To nh - 1
            groups(n) = hp(i)
            n = n + 1
        Next i
        For i = 1 To missing
            groups(n) = "0"
            n = n + 1
        Next i
        For i = 0 To nt - 1
            groups(n) = tp(i)
            n = n + 1
        Next i
    Else
        parts = Split(str, ":")
        If UBound(parts) <> 7 Then
            Exit Function
        End If
        For i = 0 To 7
            groups(i) = parts(i)
        Next i
    End If
    For i = 0 To 7
        v = NA_HexGroup(groups(i))
        If v < 0 Then
            Exit Function
        End If
        bt(2 * i) = Int(v / 256)
        bt(2 * i + 1) = v Mod 256
    Next i
    If tailBytes <> "" Then
        tb = Split(tailBytes, ",")
        For i = 0 To 3
            bt(12 + i) = CLng(tb(i))
        Next i
    End If
    r = ""
    For i = 0 To 15
        If i > 0 Then
            r = r & ","
        End If
        r = r & CStr(bt(i))
    Next i
    NA_V6Bytes = r
End Function

' An address (IPv4, or IPv6 when it has a colon) as its bytes, or "".
Public Function NA_AddrBytes(ByVal s As String) As String
    NA_AddrBytes = NA_V4Bytes(s)
    If NA_AddrBytes = "" Then
        If InStr(s, ":") > 0 Then
            NA_AddrBytes = NA_V6Bytes(s)
        End If
    End If
End Function

' A CIDR cell: "" (good), "H" (good, host bits set), or "P:" and the problem.
Public Function NA_Cidr(ByVal raw As String) As String
    Dim t As String
    Dim slash As Long
    Dim b As String
    Dim pre As String
    Dim bytes() As String
    Dim prefix As Long
    Dim maxp As Long
    Dim i As Long
    Dim keep As Long
    Dim hb As Boolean
    Dim bad As String
    NA_Cidr = ""
    t = NA_CellText(raw)
    bad = "P:" & Chr(34) & t & Chr(34) & " is no address range"
    If Len(t) > 64 Then
        NA_Cidr = "P:too long for an address range"
        Exit Function
    End If
    If NA_Up(t) = "ANY" Then
        Exit Function
    End If
    If InStr(t, ",") > 0 Or InStr(t, ";") > 0 Or InStr(t, " ") > 0 Then
        NA_Cidr = "P:one range per cell: no lists"
        Exit Function
    End If
    slash = InStr(t, "/")
    If slash = 0 Then
        b = NA_AddrBytes(t)
        If b = "" Then
            NA_Cidr = bad
        ElseIf UBound(Split(b, ",")) = 3 Then
            NA_Cidr = "P:a bare address: write " & t & "/32"
        Else
            NA_Cidr = "P:a bare address: write " & t & "/128"
        End If
        Exit Function
    End If
    b = NA_AddrBytes(Left(t, slash - 1))
    pre = Mid(t, slash + 1)
    If b = "" Then
        NA_Cidr = bad
        Exit Function
    End If
    If Len(pre) < 1 Or Len(pre) > 3 Then
        NA_Cidr = bad
        Exit Function
    End If
    If Not NA_Digits(pre) Then
        NA_Cidr = bad
        Exit Function
    End If
    prefix = CLng(pre)
    bytes = Split(b, ",")
    maxp = 128
    If UBound(bytes) = 3 Then
        maxp = 32
    End If
    If prefix > maxp Then
        NA_Cidr = bad
        Exit Function
    End If
    hb = False
    For i = 0 To UBound(bytes)
        keep = prefix - i * 8
        If keep < 0 Then
            keep = 0
        End If
        If keep > 8 Then
            keep = 8
        End If
        If CLng(bytes(i)) Mod NA_Pow2(8 - keep) <> 0 Then
            hb = True
        End If
    Next i
    If hb Then
        NA_Cidr = "H"
    End If
End Function

' One decimal port 1 to 65535 without sign, decimals or leading zeros; 0 when it is none.
Public Function NA_PortNumber(ByVal t As String) As Long
    Dim n As Long
    NA_PortNumber = 0
    If Len(t) = 0 Or Len(t) > 5 Then
        Exit Function
    End If
    If Not NA_Digits(t) Then
        Exit Function
    End If
    If Len(t) > 1 Then
        If Left(t, 1) = "0" Then
            Exit Function
        End If
    End If
    n = CLng(t)
    If n >= 1 And n <= 65535 Then
        NA_PortNumber = n
    End If
End Function

' A ports cell: "" (good) or "P:" and the problem.
Public Function NA_Ports(ByVal raw As String) As String
    Dim t As String
    Dim k As Long
    Dim a As Long
    Dim b As Long
    Dim parts() As String
    Dim i As Long
    Dim p As String
    Dim q As String
    NA_Ports = ""
    t = NA_CellText(raw)
    q = Chr(34)
    If Len(t) > 6 * NA_PORT_LIST_MAX Then
        NA_Ports = "P:too long for a port list"
        Exit Function
    End If
    If NA_Up(t) = "ANY" Then
        Exit Function
    End If
    If InStr(t, ",") > 0 And InStr(t, "-") > 0 Then
        NA_Ports = "P:a list and a range are not mixed: write one or the other"
        Exit Function
    End If
    If InStr(t, "-") > 0 Then
        k = InStr(t, "-")
        If k = 1 Then
            NA_Ports = "P:" & q & t & q & " is no port (1" & ChrW(8211) & "65535)"
            Exit Function
        End If
        a = NA_PortNumber(NA_CellText(Left(t, k - 1)))
        b = NA_PortNumber(NA_CellText(Mid(t, k + 1)))
        If a = 0 Or b = 0 Then
            NA_Ports = "P:" & q & t & q & " is no range of ports 1" & ChrW(8211) & "65535"
            Exit Function
        End If
        If a >= b Then
            NA_Ports = "P:" & q & t & q & " is no ascending range (low-high)"
        End If
        Exit Function
    End If
    parts = Split(t, ",")
    If UBound(parts) + 1 > NA_PORT_LIST_MAX Then
        NA_Ports = "P:more than " & CStr(NA_PORT_LIST_MAX) & " ports in one list"
        Exit Function
    End If
    For i = 0 To UBound(parts)
        p = NA_CellText(parts(i))
        If p = "" Then
            NA_Ports = "P:an empty item in the list"
            Exit Function
        End If
        If NA_PortNumber(p) = 0 Then
            NA_Ports = "P:" & q & p & q & " is no port (1" & ChrW(8211) & "65535)"
            Exit Function
        End If
    Next i
End Function

' One port cell (a NAT rule's): "" or "P:" and the problem.
Public Function NA_Port(ByVal raw As String) As String
    Dim t As String
    NA_Port = ""
    t = NA_CellText(raw)
    If NA_PortNumber(t) = 0 Then
        NA_Port = "P:" & Chr(34) & NA_Clip(t, 16) & Chr(34) & " is no port (one number 1" & ChrW(8211) & "65535)"
    End If
End Function

' One IPv4 address cell: "" or "P:" and the problem.
Public Function NA_Ipv4(ByVal raw As String) As String
    Dim t As String
    NA_Ipv4 = ""
    t = NA_CellText(raw)
    If Len(t) > 15 Then
        NA_Ipv4 = "P:one IPv4 address, e.g. 203.0.113.5"
        Exit Function
    End If
    If NA_Up(t) = "ANY" Then
        NA_Ipv4 = "P:ANY is not allowed: one IPv4 address"
        Exit Function
    End If
    If InStr(t, "/") > 0 Then
        NA_Ipv4 = "P:one IPv4 address, without a prefix length"
        Exit Function
    End If
    If NA_V4Bytes(t) = "" Then
        NA_Ipv4 = "P:" & Chr(34) & t & Chr(34) & " is no IPv4 address"
    End If
End Function

' An ICMP type or code cell (ANY or 0 to 255): "" or "P:" and the problem.
Public Function NA_Icmp(ByVal raw As String) As String
    Dim t As String
    NA_Icmp = ""
    t = NA_CellText(raw)
    If NA_Up(t) = "ANY" Then
        Exit Function
    End If
    If Len(t) < 1 Or Len(t) > 3 Then
        NA_Icmp = "P:" & Chr(34) & NA_Clip(t, 8) & Chr(34) & " is no ICMP value (ANY or 0" & ChrW(8211) & "255)"
        Exit Function
    End If
    If Not NA_Digits(t) Then
        NA_Icmp = "P:" & Chr(34) & NA_Clip(t, 8) & Chr(34) & " is no ICMP value (ANY or 0" & ChrW(8211) & "255)"
        Exit Function
    End If
    If Len(t) > 1 Then
        If Left(t, 1) = "0" Then
            NA_Icmp = "P:" & Chr(34) & NA_Clip(t, 8) & Chr(34) & " is no ICMP value (ANY or 0" & ChrW(8211) & "255)"
            Exit Function
        End If
    End If
    If CLng(t) > 255 Then
        NA_Icmp = "P:" & t & " is over 255"
    End If
End Function

' An ICMP type's name and codes, "name~|0|1|", or "" for a type that is not in the table (it takes any code).
Public Function NA_IcmpType(ByVal t As String) As String
    NA_IcmpType = ""
    Select Case t
${icmpTable.join('\n')}
    End Select
End Function

' Does an ICMP row's code (value) fit its type (optype)? "" or the problem: a numeric code needs a numeric type and
' must be one of its codes; with the type ANY or empty only ANY. Cells of bad grammar have their own problem.
Public Function NA_IcmpFit(ByVal value As String, ByVal optype As String) As String
    Dim c As String
    Dim t As String
    Dim k As String
    Dim f() As String
    Dim inner As String
    NA_IcmpFit = ""
    c = NA_CellText(value)
    If NA_IsEmpty(value) Or NA_IsAny(value) Then
        Exit Function
    End If
    If NA_Icmp(value) <> "" Then
        Exit Function
    End If
    If NA_IsEmpty(optype) Then
        NA_IcmpFit = c & " needs a p-option-type: choose the type first, or write ANY"
        Exit Function
    End If
    t = NA_CellText(optype)
    If NA_IsAny(optype) Then
        NA_IcmpFit = c & " is a code of one type, but p-option-type is ANY: choose the type, or write ANY"
        Exit Function
    End If
    If NA_Icmp(optype) <> "" Then
        Exit Function
    End If
    k = NA_IcmpType(t)
    If k = "" Then
        Exit Function
    End If
    f = Split(k, "~")
    If InStr(f(1), "|" & c & "|") > 0 Then
        Exit Function
    End If
${icmpV6.join('\n')}
    inner = Replace(Mid(f(1), 2, Len(f(1)) - 2), "|", ", ")
    If InStr(inner, ",") = 0 Then
        NA_IcmpFit = c & " is no code of ICMP type " & t & " (" & f(0) & "): it has only code " & inner & ", or write ANY"
    Else
        NA_IcmpFit = c & " is no code of ICMP type " & t & " (" & f(0) & "): it has the codes " & inner & ", or write ANY"
    End If
End Function

' A planning number cell (0 or more, decimals, no sign or unit): "" or "P:" and the problem.
Public Function NA_Number(ByVal raw As String) As String
    Dim t As String
    Dim parts() As String
    Dim ok As Boolean
    NA_Number = ""
    t = NA_CellText(raw)
    ok = False
    If Len(t) <= 20 Then
        parts = Split(t, ".")
        If UBound(parts) = 0 Then
            ok = NA_Digits(parts(0))
        ElseIf UBound(parts) = 1 Then
            ok = (NA_Digits(parts(0)) And NA_Digits(parts(1)))
        End If
    End If
    If Not ok Then
        NA_Number = "P:" & Chr(34) & NA_Clip(t, 16) & Chr(34) & " is no number " & ChrW(8805) & " 0 (without a unit)"
    End If
End Function

' An enumerated value in contract spelling (any case), or "" when it is none of the list "|A|B|".
Public Function NA_EnumVal(ByVal values As String, ByVal raw As String) As String
    Dim t As String
    Dim u As String
    NA_EnumVal = ""
    t = NA_CellText(raw)
    If Len(t) > 32 Then
        Exit Function
    End If
    u = NA_Up(t)
    If InStr(u, ",") > 0 Then
        u = Replace(u, " ", "")
        If u = "UDP,TCP" Then
            u = "TCP,UDP"
        End If
    End If
    If InStr(values, "|" & u & "|") > 0 Then
        NA_EnumVal = u
    End If
End Function

' The column table of this ruleset: "grammar~empty~matching~expected~values", or "" for a column that is none.
Public Function NA_Spec(ByVal colId As String) As String
    NA_Spec = ""
    Select Case colId
${spec.join('\n')}
    End Select
End Function

' Does a column apply to a row of this protocol / NAT type? One that does not must stay empty.
Public Function NA_Applies(ByVal colId As String, ByVal ptype As String, ByVal nattype As String, ByVal optype As String) As Boolean
    Dim p As String
    Dim t As String
    p = NA_EnumVal(${vbaString(list(P_TYPES))}, ptype)
    t = NA_EnumVal(${vbaString(list(NAT_TYPES))}, nattype)
${applies.join('\n')}
End Function

' Is a translation-ip no interface name: ANY, over 64 characters, with the dots of an address, or with , ; : or a space?
Public Function NA_NoIface(ByVal value As String) As Boolean
    Dim t As String
    Dim i As Long
    Dim dots As Long
    Dim c As String
    t = NA_CellText(value)
    NA_NoIface = (NA_IsAny(t) Or Len(t) > 64)
    If NA_NoIface Then
        Exit Function
    End If
    dots = 0
    For i = 1 To Len(t)
        c = Mid(t, i, 1)
        If c = "." Then
            dots = dots + 1
        End If
        If c = "," Or c = ";" Or c = ":" Or c = " " Then
            NA_NoIface = True
            Exit Function
        End If
    Next i
    NA_NoIface = (dots > 2)
End Function

' One cell's verdict: "" (good), "W|message" (a warning) or "E|message" (an error). value is the cell as text;
' ptype, nattype and optype (p-option-type) are the row's cells (what decides whether a column applies).
Public Function NA_Check(ByVal colId As String, ByVal value As String, ByVal ptype As String, ByVal nattype As String, ByVal optype As String) As String
    Dim spec As String
    Dim f() As String
    Dim grammar As String
    Dim p As String
    Dim q As String
    Dim nat As Boolean
    NA_Check = ""
    spec = NA_Spec(colId)
    If spec = "" Then
        Exit Function
    End If
    f = Split(spec, "~")
    grammar = f(0)
    nat = (NA_KIND = "nat_rules")
    If Len(value) > NA_CELL_MAX Then
        NA_Check = "E|" & colId & " is longer than " & CStr(NA_CELL_MAX) & " characters"
        Exit Function
    End If
    If Not NA_Applies(colId, ptype, nattype, optype) Then
        If Not NA_IsEmpty(value) Then
            If Not ((grammar = "ports" Or (colId = "p-option-code" And NA_EnumVal(${vbaString(list(P_TYPES))}, ptype) = "IPV6")) And NA_IsAny(value)) Then
                If nat Then
                    q = NA_EnumVal(${vbaString(list(NAT_TYPES))}, nattype)
                    If q = "SNAT" Then
                        NA_Check = "E|" & colId & " doesn't apply to a source NAT rule: leave it empty"
                    ElseIf q = "NO_NAT" Then
                        NA_Check = "E|" & colId & " doesn't apply to a NO_NAT rule: leave it empty"
                    Else
                        NA_Check = "E|" & colId & " doesn't apply with p-type ANY: leave it empty"
                    End If
                ElseIf colId = "p-option-code" And NA_EnumVal(${vbaString(list(P_TYPES))}, ptype) = "IPV6" Then
                    NA_Check = "E|" & colId & " applies to IPV6 only with p-option-type 43 (the routing header's type): leave it empty or ANY"
                ElseIf grammar = "icmp" Then
                    NA_Check = "E|" & colId & " applies only to ICMP and IPV6 (an extension header): leave it empty"
                Else
                    NA_Check = "E|" & colId & " applies only to TCP, UDP and SCTP: leave it empty"
                End If
            End If
        End If
        Exit Function
    End If
    If NA_IsEmpty(value) Then
        If grammar = "icmp" And NA_EnumVal(${vbaString(list(P_TYPES))}, ptype) = "IPV6" Then
            Exit Function
        End If
        If nat And colId = "network-interface" And NA_EnumVal(${vbaString(list(NAT_TYPES))}, nattype) = "DNAT" Then
            Exit Function
        End If
        If nat And colId = "nat-ip" And NA_EnumVal(${vbaString(list(NAT_TYPES))}, nattype) = "SNAT" Then
            Exit Function
        End If
        If nat And (colId = "nat-ip" Or colId = "translation-ip") And NA_EnumVal(${vbaString(list(NAT_TYPES))}, nattype) = "NO_NAT" Then
            Exit Function
        End If
        If f(1) = "warn" Then
            If f(2) = "1" Then
                If nat Then
                    NA_Check = "W|" & colId & " is empty: fill it in (an empty field is never ANY; the row isn't simulated until it is)"
                Else
                    NA_Check = "W|" & colId & " is empty: fill it in (an empty field is never ANY; the row isn't evaluated until it is)"
                End If
            Else
                NA_Check = "W|" & colId & " is empty: fill it in"
            End If
        End If
        Exit Function
    End If
    p = ""
    q = NA_CellText(value)
    Select Case grammar
        Case "cidr"
            p = NA_Cidr(value)
        Case "ports"
            p = NA_Ports(value)
        Case "icmp"
            p = NA_Icmp(value)
        Case "ipv4", "nat-to"
            p = NA_Ipv4(value)
        Case "port"
            p = NA_Port(value)
        Case "number"
            p = NA_Number(value)
        Case "enum"
            If NA_EnumVal(f(4), value) = "" Then
                p = "P:" & Chr(34) & NA_Clip(q, 40) & Chr(34) & " is not one of " & f(3)
            End If
    End Select
    If p = "" And colId = "p-option-code" And Not nat Then
        If NA_EnumVal(${vbaString(list(P_TYPES))}, ptype) = "ICMP" Then
            q = NA_IcmpFit(value, optype)
            If q <> "" Then
                NA_Check = "E|" & colId & ": " & q
                Exit Function
            End If
        End If
    End If
    If nat And colId = "translation-ip" Then
        q = NA_EnumVal(${vbaString(list(NAT_TYPES))}, nattype)
        If q = "NO_NAT" Then
            p = ""
            If NA_NoIface(value) Then
                p = "P:a NO_NAT row translates to nothing: name the interface its traffic leaves by, or leave it empty"
            End If
        ElseIf q = "SNAT" Then
            If Not NA_NoIface(value) Then
                p = ""
            End If
        End If
    End If
    If Left(p, 2) = "P:" Then
        NA_Check = "E|" & colId & ": " & Mid(p, 3)
    ElseIf p = "H" Then
        NA_Check = "W|" & colId & ": " & q & " has host bits set; it matches its whole network (kept as written)"
    End If
End Function

' The plain "id" cell (the editor's header): "" (blank, or a row id of this ruleset) or "W|message" (model/ruleset.ts idAliasProblem).
Public Function NA_IdAlias(ByVal value As String) As String
    Dim t As String
    Dim d As String
    NA_IdAlias = ""
    t = NA_CellText(value)
    If t = "" Then
        Exit Function
    End If
    If Len(t) <= 24 And Left(t, Len(NA_ID_PREFIX)) = NA_ID_PREFIX Then
        d = Mid(t, Len(NA_ID_PREFIX) + 1)
        If Len(d) >= 1 And Len(d) <= 15 And NA_Digits(d) Then
            If Left(d, 1) <> "0" Then
                Exit Function
            End If
        End If
    End If
    NA_IdAlias = "W|" & Chr(34) & ${vbaString(ID_ALIAS)} & Chr(34) & " holds no row id of " & ${vbaString(RULESET_NAME[kind])} & " (" & NA_ID_PREFIX & "1, " & NA_ID_PREFIX & "2 " & ChrW(8230) & ")."
End Function

' The netatlas-id cell: "" (blank or well-formed) or "W|message" (a warning: malformed).
Public Function NA_IdCheck(ByVal value As String) As String
    Dim t As String
    Dim at As Long
    Dim id As String
    Dim hash As String
    Dim i As Long
    Dim c As Long
    Dim q As String
    NA_IdCheck = ""
    t = NA_CellText(value)
    If t = "" Then
        Exit Function
    End If
    q = Chr(34)
    at = InStrRev(t, "@")
    If at = 0 Then
        NA_IdCheck = "W|" & q & "netatlas-id" & q & " holds no " & q & "@" & q & ": expected <id>@<8 hex digits>, as exported."
        Exit Function
    End If
    id = Left(t, at - 1)
    hash = NA_Low(Mid(t, at + 1))
    If Len(id) < 1 Or Len(id) > 64 Then
        NA_IdCheck = "W|" & q & "netatlas-id" & q & " holds an id that is not one (letters, digits, " & q & "_" & q & ", " & q & "." & q & " and " & q & "-" & q & ", at most 64)."
        Exit Function
    End If
    For i = 1 To Len(id)
        c = NA_Code(Mid(id, i, 1))
        If Not ((c >= 48 And c <= 57) Or (c >= 65 And c <= 90) Or (c >= 97 And c <= 122) Or c = 95 Or (i > 1 And (c = 46 Or c = 45))) Then
            NA_IdCheck = "W|" & q & "netatlas-id" & q & " holds an id that is not one (letters, digits, " & q & "_" & q & ", " & q & "." & q & " and " & q & "-" & q & ", at most 64)."
            Exit Function
        End If
    Next i
    If Len(hash) <> 8 Then
        NA_IdCheck = "W|" & q & "netatlas-id" & q & " holds a baseline that is not 8 hex digits."
        Exit Function
    End If
    For i = 1 To 8
        c = NA_Code(Mid(hash, i, 1))
        If Not ((c >= 48 And c <= 57) Or (c >= 97 And c <= 102)) Then
            NA_IdCheck = "W|" & q & "netatlas-id" & q & " holds a baseline that is not 8 hex digits."
            Exit Function
        End If
    Next i
End Function
${VBA_PURE_END}`.split('\n');
}

/** The workbook-facing part: reads the sheet, marks cells, never touches anything else. */
function glue(): string[] {
  return `
' ---- the sheet: header by text, cell fills and notes ----

Private Const NA_NOTE As String = "NetAtlas: "

Private Function NA_HeaderText(ByVal ws As Worksheet, ByVal hr As Long, ByVal c As Long) As String
    Dim v As Variant
    v = ws.Cells(hr, c).Value2
    If IsError(v) Or IsEmpty(v) Or IsNull(v) Then
        NA_HeaderText = ""
    Else
        NA_HeaderText = NA_CellText(CStr(v))
    End If
End Function

' A cell as text: numbers with a decimal point whatever the language settings, errors and dates as displayed.
Private Function NA_CellValue(ByVal cel As Range) As String
    Dim v As Variant
    v = cel.Value2
    If IsError(v) Then
        NA_CellValue = cel.Text
    ElseIf IsEmpty(v) Or IsNull(v) Then
        NA_CellValue = ""
    ElseIf VarType(v) = vbString Then
        NA_CellValue = v
    ElseIf VarType(v) = vbDouble Or VarType(v) = vbSingle Or VarType(v) = vbLong Or VarType(v) = vbInteger Or VarType(v) = vbCurrency Then
        NA_CellValue = Trim(Str(v))
    Else
        NA_CellValue = cel.Text
    End If
End Function

Private Function NA_IsIdHeader(ByVal h As String) As Boolean
    NA_IsIdHeader = (h = "netatlas-id" Or Left(h, 12) = "netatlas-id ")
End Function

' The header row: the first of rows 1 to 5 with at least three cells that are column ids (row 1 is the band
' above the header in the newer layout, the header itself in the older one).
Private Function NA_HeaderRow(ByVal ws As Worksheet) As Long
    Dim r As Long
    Dim c As Long
    Dim n As Long
    For r = 1 To 5
        n = 0
        For c = 1 To 30
            If NA_Spec(NA_HeaderText(ws, r, c)) <> "" Then
                n = n + 1
            End If
        Next c
        If n >= 3 Then
            NA_HeaderRow = r
            Exit Function
        End If
    Next r
    NA_HeaderRow = 1
End Function

Private Function NA_LastCol(ByVal ws As Worksheet, ByVal hr As Long) As Long
    Dim c As Long
    c = 1
    Do While c < 256
        If NA_IsEmpty(NA_CellValue(ws.Cells(hr, c + 1))) Then
            Exit Do
        End If
        c = c + 1
    Loop
    NA_LastCol = c
End Function

Private Function NA_LastRow(ByVal ws As Worksheet) As Long
    NA_LastRow = ws.UsedRange.Row + ws.UsedRange.Rows.Count - 1
End Function

Private Sub NA_ClearMark(ByVal cel As Range)
    Dim colr As Long
    colr = cel.Interior.Color
    If cel.Interior.Pattern <> xlNone And (colr = RGB(255, 199, 206) Or colr = RGB(255, 235, 156)) Then
        cel.Interior.Pattern = xlNone
    End If
    If Not cel.Comment Is Nothing Then
        If Left(cel.Comment.Text, Len(NA_NOTE)) = NA_NOTE Then
            cel.Comment.Delete
        End If
    End If
End Sub

Private Sub NA_Mark(ByVal cel As Range, ByVal verdict As String, ByVal expected As String)
    Dim msg As String
    If verdict = "" Then
        NA_ClearMark cel
        Exit Sub
    End If
    msg = Mid(verdict, 3)
    If Left(verdict, 1) = "E" Then
        cel.Interior.Color = RGB(255, 199, 206)
    Else
        cel.Interior.Color = RGB(255, 235, 156)
    End If
    If Not cel.Comment Is Nothing Then
        If Left(cel.Comment.Text, Len(NA_NOTE)) = NA_NOTE Then
            cel.Comment.Delete
        End If
    End If
    If cel.Comment Is Nothing Then
        If expected = "" Then
            cel.AddComment NA_NOTE & msg
        Else
            cel.AddComment NA_NOTE & msg & vbLf & "Expected: " & expected
        End If
    End If
End Sub

' Checks the rows first..last of a sheet (every column found by its header text); returns how many cells need attention.
Private Function NA_CheckRows(ByVal ws As Worksheet, ByVal first As Long, ByVal last As Long) As Long
    Dim lastCol As Long
    Dim hr As Long
    Dim ids() As String
    Dim c As Long
    Dim r As Long
    Dim h As String
    Dim cPType As Long
    Dim cNat As Long
    Dim cOpt As Long
    Dim ptype As String
    Dim nattype As String
    Dim optype As String
    Dim verdict As String
    Dim spec As String
    Dim f() As String
    Dim expected As String
    Dim bad As Long
    hr = NA_HeaderRow(ws)
    lastCol = NA_LastCol(ws, hr)
    If lastCol < 1 Then
        Exit Function
    End If
    ReDim ids(1 To lastCol)
    cPType = 0
    cNat = 0
    cOpt = 0
    For c = 1 To lastCol
        h = NA_HeaderText(ws, hr, c)
        If NA_IsIdHeader(h) Then
            ids(c) = "@id"
        ElseIf h = "id" Then
            ids(c) = "@alias"
        ElseIf NA_Spec(h) <> "" Then
            ids(c) = h
            If h = "p-type" Then
                cPType = c
            End If
            If h = "nat-type" Then
                cNat = c
            End If
            If h = "p-option-type" Then
                cOpt = c
            End If
        Else
            ids(c) = ""
        End If
    Next c
    If first < hr + 1 Then
        first = hr + 1
    End If
    For r = first To last
        ptype = ""
        nattype = ""
        optype = ""
        If cOpt > 0 Then
            optype = NA_CellValue(ws.Cells(r, cOpt))
        End If
        If cPType > 0 Then
            ptype = NA_CellValue(ws.Cells(r, cPType))
        End If
        If cNat > 0 Then
            nattype = NA_CellValue(ws.Cells(r, cNat))
        End If
        For c = 1 To lastCol
            If ids(c) = "@id" Then
                verdict = NA_IdCheck(NA_CellValue(ws.Cells(r, c)))
                NA_Mark ws.Cells(r, c), verdict, "<id>@<8 hex digits>, or empty for a new row"
            ElseIf ids(c) = "@alias" Then
                verdict = NA_IdAlias(NA_CellValue(ws.Cells(r, c)))
                NA_Mark ws.Cells(r, c), verdict, "a row id, or empty for a new row"
            ElseIf ids(c) <> "" Then
                verdict = NA_Check(ids(c), NA_CellValue(ws.Cells(r, c)), ptype, nattype, optype)
                spec = NA_Spec(ids(c))
                f = Split(spec, "~")
                expected = f(3)
                NA_Mark ws.Cells(r, c), verdict, expected
            Else
                verdict = ""
            End If
            If verdict <> "" Then
                bad = bad + 1
            End If
        Next c
    Next r
    NA_CheckRows = bad
End Function

' Checks the rows the changed cells are in (the sheet's Worksheet_Change calls this with its Target).
Public Sub NetAtlasCheckRange(ByVal target As Range)
    Dim ws As Worksheet
    Dim area As Range
    Dim lastRow As Long
    Dim a As Long
    Dim b As Long
    Dim n As Long
    Dim wasEvents As Boolean
    On Error GoTo NetAtlasDone
    Set ws = target.Worksheet
    If ws.Name <> NA_KIND Then
        Exit Sub
    End If
    wasEvents = Application.EnableEvents
    Application.EnableEvents = False
    Application.ScreenUpdating = False
    lastRow = NA_LastRow(ws)
    For Each area In target.Areas
        a = area.Row
        b = area.Row + area.Rows.Count - 1
        If b > lastRow Then
            b = lastRow
        End If
        If b >= a Then
            n = n + NA_CheckRows(ws, a, b)
        End If
    Next area
NetAtlasDone:
    Application.ScreenUpdating = True
    Application.EnableEvents = wasEvents
End Sub

' Checks the whole sheet and says how many cells need attention.
Public Sub NetAtlasCheckAll()
    Dim ws As Worksheet
    Dim n As Long
    Dim wasEvents As Boolean
    Dim errText As String
    On Error GoTo NetAtlasDone
    Set ws = ActiveSheet
    If ws.Name <> NA_KIND Then
        MsgBox "Open the sheet " & NA_KIND & " first.", vbExclamation, "NetAtlas"
        Exit Sub
    End If
    wasEvents = Application.EnableEvents
    Application.EnableEvents = False
    Application.ScreenUpdating = False
    n = NA_CheckRows(ws, 1, NA_LastRow(ws))
NetAtlasDone:
    If Err.Number <> 0 Then
        errText = Err.Description
    End If
    Application.ScreenUpdating = True
    Application.EnableEvents = wasEvents
    If errText <> "" Then
        MsgBox "The check stopped: " & errText & " (a protected sheet cannot be marked).", vbExclamation, "NetAtlas"
    ElseIf n = 0 Then
        MsgBox "Every cell follows the NetAtlas rules.", vbInformation, "NetAtlas"
    Else
        MsgBox CStr(n) & " cell(s) need attention: they are marked, and the note on each says why.", vbExclamation, "NetAtlas"
    End If
End Sub`.split('\n');
}

const crlf = (lines: string[]): string => lines.join('\r\n') + '\r\n';

/** The VBA module `NetAtlasChecks` of the sheet named `kind`: one standard module, CRLF, ASCII. */
export function vbaModuleSource(kind: RulesetKind): string {
  const head = [
    'Attribute VB_Name = "NetAtlasChecks"',
    'Option Explicit',
    '',
    "' NetAtlas: the rules of the sheet " + kind + ' (the same as the application\'s), as VBA.',
    "' GENERATED from src/model/ruleset.ts by src/model/ruleset-vba.ts: do not edit.",
    "' It reads the cells of this sheet and marks the ones that break a rule (a fill and a note); nothing else.",
    '',
  ];
  return crlf(head.concat(pureRules(kind), glue()));
}

/** One vector of the shared test vectors: a cell, its row's context, and the verdict NA_Check must give. */
export interface VbaVector {
  kind: RulesetKind | 'any';
  /** the column id, or "netatlas-id" */
  column: string;
  value: string;
  ptype: string;
  nattype: string;
  /** the row's p-option-type cell (only where it decides applicability) */
  optype?: string;
  /** NA_Check's (NA_IdCheck's) result: "", "W|message" or "E|message" */
  expect: string;
}

const CHUNK = 40;

/** The optional self-check module for the one manual check in Excel: it runs the vectors of this ruleset through NA_Check. */
export function vbaSelfCheckSource(kind: RulesetKind, vectors: readonly VbaVector[]): string {
  const mine = vectors.filter((v) => v.kind === kind || v.kind === 'any');
  const chunks: VbaVector[][] = [];
  for (let i = 0; i < mine.length; i += CHUNK) chunks.push(mine.slice(i, i + CHUNK));
  const lines: string[] = ['Attribute VB_Name = "NetAtlasSelfCheck"', 'Option Explicit', '', "' NetAtlas: runs the shared test vectors of the sheet " + kind + ' through the checks (NetAtlasChecks) and reports the differences.', "' GENERATED by src/model/ruleset-vba.ts: do not edit. Not part of the shipped workbook.", ''];
  chunks.forEach((ch, k) => {
    lines.push(`Private Sub NA_Vec${k}(ByVal i As Long, ByRef col As String, ByRef val As String, ByRef ptype As String, ByRef nattype As String, ByRef optype As String, ByRef want As String)`, '    Select Case i');
    ch.forEach((v, j) => {
      lines.push(`        Case ${k * CHUNK + j + 1}`, `            col = ${vbaString(v.column)}: val = ${vbaString(v.value)}: ptype = ${vbaString(v.ptype)}: nattype = ${vbaString(v.nattype)}: optype = ${vbaString(v.optype || '')}: want = ${vbaString(v.expect)}`);
    });
    lines.push('    End Select', 'End Sub', '');
  });
  const dispatch = chunks.map((_, k) => `    If i > ${k * CHUNK} And i <= ${(k + 1) * CHUNK} Then\r\n        NA_Vec${k} i, col, val, ptype, nattype, optype, want\r\n    End If`).join('\r\n');
  lines.push(
    'Private Sub NA_Vec(ByVal i As Long, ByRef col As String, ByRef val As String, ByRef ptype As String, ByRef nattype As String, ByRef optype As String, ByRef want As String)',
    ...(dispatch ? dispatch.split('\r\n') : []),
    'End Sub',
    '',
    'Public Sub NetAtlasSelfCheck()',
    '    Dim i As Long',
    '    Dim col As String',
    '    Dim val As String',
    '    Dim ptype As String',
    '    Dim nattype As String',
    '    Dim optype As String',
    '    Dim want As String',
    '    Dim got As String',
    '    Dim bad As Long',
    '    Dim report As String',
    `    For i = 1 To ${mine.length}`,
    '        NA_Vec i, col, val, ptype, nattype, optype, want',
    '        If col = "netatlas-id" Then',
    '            got = NetAtlasChecks.NA_IdCheck(val)',
    '        ElseIf col = "id" Then',
    '            got = NetAtlasChecks.NA_IdAlias(val)',
    '        Else',
    '            got = NetAtlasChecks.NA_Check(col, val, ptype, nattype, optype)',
    '        End If',
    '        If got <> want Then',
    '            bad = bad + 1',
    '            If bad <= 10 Then',
    '                report = report & vbLf & "#" & CStr(i) & " " & col & " [" & val & "]: want [" & want & "], got [" & got & "]"',
    '            End If',
    '        End If',
    '    Next i',
    '    If bad = 0 Then',
    `        MsgBox "All ${mine.length} vectors agree with the application.", vbInformation, "NetAtlas self-check"`,
    '    Else',
    '        MsgBox CStr(bad) & " of ' + String(mine.length) + ' vectors differ:" & report, vbExclamation, "NetAtlas self-check"',
    '    End If',
    'End Sub',
  );
  return crlf(lines);
}
