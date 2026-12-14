"""Plain-text extraction for uploaded documents (PDF, DOCX, TXT, MD).

Uses only the standard library. The PDF reader handles what common exporters
(Word, Google Docs, Chrome, LibreOffice) produce: compressed and object streams,
fonts with ToUnicode maps, TJ kerning arrays, and text inside form XObjects.
Scanned PDFs (images only) have no text to extract and raise DocumentTextError.
"""

from __future__ import annotations

import base64
import re
import zipfile
import zlib
from dataclasses import dataclass, field
from io import BytesIO
from xml.etree import ElementTree

MAX_DOCUMENT_BYTES = 5 * 1024 * 1024
MAX_PDF_PAGES = 200


class DocumentTextError(ValueError):
    """The document cannot be read as text; the message is safe to show users."""


def extract_document_text(filename: str, data: bytes) -> str:
    """Return the document's text with normalized whitespace."""
    if len(data) > MAX_DOCUMENT_BYTES:
        raise DocumentTextError("The file is larger than 5 MB.")
    name = filename.lower()
    if name.endswith(".pdf") or data.startswith(b"%PDF-"):
        text = pdf_text(data)
    elif name.endswith(".docx"):
        text = docx_text(data)
    elif name.endswith((".txt", ".md", ".markdown", ".text")):
        text = _decode_text(data)
    else:
        raise DocumentTextError("Upload a PDF, Word (.docx), .txt or .md file.")
    text = _normalize(text)
    if not text:
        raise DocumentTextError(
            "No text was found in this file. If it is a scanned document, paste the script instead."
        )
    return text


def _decode_text(data: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-16"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1")


def _normalize(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    lines = [re.sub(r"[ \t ]+", " ", line).strip() for line in text.split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


# ----- DOCX -----------------------------------------------------------------------

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def docx_text(data: bytes) -> str:
    try:
        with zipfile.ZipFile(BytesIO(data)) as archive:
            info = archive.getinfo("word/document.xml")
            if info.file_size > 50 * 1024 * 1024:
                raise DocumentTextError("This Word document is too large to read.")
            root = ElementTree.fromstring(archive.read(info))
    except (zipfile.BadZipFile, KeyError, ElementTree.ParseError) as exc:
        raise DocumentTextError(
            "This Word file could not be read. Save it again as .docx."
        ) from exc
    paragraphs = []
    for paragraph in root.iter(f"{_W}p"):
        parts = []
        for node in paragraph.iter():
            if node.tag == f"{_W}t" and node.text:
                parts.append(node.text)
            elif node.tag == f"{_W}tab":
                parts.append("\t")
            elif node.tag in (f"{_W}br", f"{_W}cr"):
                parts.append("\n")
        paragraphs.append("".join(parts))
    return "\n".join(paragraphs)


# ----- PDF: objects -------------------------------------------------------------------


@dataclass(frozen=True)
class Ref:
    num: int


@dataclass
class Stream:
    meta: dict
    raw: bytes


class Name(str):
    """A PDF name such as /Font (stored without the slash)."""


_DELIMITERS = b"()<>[]{}/%"
_WHITESPACE = b" \t\r\n\x0c\x00"
_NUMBER = re.compile(rb"[+-]?(\d+\.?\d*|\.\d+)")


class _Lexer:
    def __init__(self, data: bytes, pos: int = 0):
        self.data, self.pos = data, pos

    def skip_space(self) -> None:
        data, length = self.data, len(self.data)
        while self.pos < length:
            char = data[self.pos]
            if char in _WHITESPACE:
                self.pos += 1
            elif char == 0x25:  # % comment
                end = data.find(b"\n", self.pos)
                self.pos = length if end < 0 else end + 1
            else:
                break

    def token(self):
        """Next token: a parsed value, or ('op', bytes) for a keyword/operator."""
        self.skip_space()
        data = self.data
        if self.pos >= len(data):
            return None
        char = data[self.pos : self.pos + 1]
        if char == b"/":
            end = self.pos + 1
            while (
                end < len(data)
                and data[end] not in _WHITESPACE
                and data[end] not in _DELIMITERS
            ):
                end += 1
            raw = data[self.pos + 1 : end]
            self.pos = end
            return Name(
                re.sub(
                    rb"#([0-9A-Fa-f]{2})", lambda m: bytes([int(m.group(1), 16)]), raw
                ).decode("latin-1")
            )
        if char == b"(":
            return self._literal_string()
        if data[self.pos : self.pos + 2] == b"<<":
            self.pos += 2
            return ("op", b"<<")
        if data[self.pos : self.pos + 2] == b">>":
            self.pos += 2
            return ("op", b">>")
        if char == b"<":
            end = data.find(b">", self.pos)
            end = len(data) if end < 0 else end
            hexdigits = re.sub(rb"[^0-9A-Fa-f]", b"", data[self.pos + 1 : end])
            self.pos = end + 1
            if len(hexdigits) % 2:
                hexdigits += b"0"
            return bytes.fromhex(hexdigits.decode())
        if char in (b"[", b"]", b"{", b"}"):
            self.pos += 1
            return ("op", char)
        match = _NUMBER.match(data, self.pos)
        if match and match.end() > self.pos:
            self.pos = match.end()
            text = match.group(0)
            return float(text) if b"." in text else int(text)
        end = self.pos
        while (
            end < len(data)
            and data[end] not in _WHITESPACE
            and data[end] not in _DELIMITERS
        ):
            end += 1
        if end == self.pos:
            end += 1
        word = data[self.pos : end]
        self.pos = end
        return ("op", word)

    def _literal_string(self) -> bytes:
        data, out, depth = self.data, bytearray(), 1
        self.pos += 1
        escapes = {ord("n"): 10, ord("r"): 13, ord("t"): 9, ord("b"): 8, ord("f"): 12}
        while self.pos < len(data):
            char = data[self.pos]
            self.pos += 1
            if char == 0x5C:  # backslash
                if self.pos >= len(data):
                    break
                nxt = data[self.pos]
                self.pos += 1
                if nxt in escapes:
                    out.append(escapes[nxt])
                elif 0x30 <= nxt <= 0x37:
                    digits = bytes([nxt])
                    while (
                        len(digits) < 3
                        and self.pos < len(data)
                        and 0x30 <= data[self.pos] <= 0x37
                    ):
                        digits += data[self.pos : self.pos + 1]
                        self.pos += 1
                    out.append(int(digits, 8) & 0xFF)
                elif nxt == 0x0D:
                    if self.pos < len(data) and data[self.pos] == 0x0A:
                        self.pos += 1
                elif nxt != 0x0A:
                    out.append(nxt)
            elif char == 0x28:
                depth += 1
                out.append(char)
            elif char == 0x29:
                depth -= 1
                if depth == 0:
                    break
                out.append(char)
            else:
                out.append(char)
        return bytes(out)

    def value(self):
        """Parse one complete object value (dict, array, ref, scalar)."""
        tok = self.token()
        return self._complete(tok)

    def _complete(self, tok):
        if isinstance(tok, tuple):
            op = tok[1]
            if op == b"<<":
                result = {}
                while True:
                    key = self.token()
                    if key is None or key == ("op", b">>"):
                        return result
                    result[str(key)] = self.value()
            if op == b"[":
                items = []
                while True:
                    item = self.token()
                    if item is None or item == ("op", b"]"):
                        return items
                    items.append(self._complete(item))
            if op == b"true":
                return True
            if op == b"false":
                return False
            if op == b"null":
                return None
            if op == b"R":
                return tok
            return tok
        if isinstance(tok, int):
            # Look ahead for "gen R" to form an indirect reference.
            saved = self.pos
            gen = self.token()
            if isinstance(gen, int):
                keyword = self.token()
                if keyword == ("op", b"R"):
                    return Ref(tok)
            self.pos = saved
        return tok


_OBJECT = re.compile(rb"(?<![0-9])(\d+)\s+(\d+)\s+obj\b")


class _PdfDocument:
    def __init__(self, data: bytes):
        self.data = data
        self.objects: dict[int, object] = {}
        self._parse_objects()

    def _parse_objects(self) -> None:
        data = self.data
        for match in _OBJECT.finditer(data):
            num = int(match.group(1))
            lexer = _Lexer(data, match.end())
            try:
                value = lexer.value()
            except (ValueError, IndexError, RecursionError):
                continue
            lexer.skip_space()
            if isinstance(value, dict) and data.startswith(b"stream", lexer.pos):
                start = lexer.pos + len(b"stream")
                if data.startswith(b"\r\n", start):
                    start += 2
                elif data[start : start + 1] in (b"\n", b"\r"):
                    start += 1
                length = value.get("Length")
                end = -1
                if isinstance(length, int) and data.startswith(
                    b"endstream", self._skip_eol(start + length)
                ):
                    end = start + length
                if end < 0:
                    end = data.find(b"endstream", start)
                    if end < 0:
                        continue
                value = Stream(value, data[start:end])
            # Later definitions (incremental updates) win.
            self.objects[num] = value
        for value in list(self.objects.values()):
            if isinstance(value, Stream) and value.meta.get("Type") == "ObjStm":
                self._expand_object_stream(value)

    def _skip_eol(self, pos: int) -> int:
        while pos < len(self.data) and self.data[pos] in b"\r\n \t":
            pos += 1
        return pos

    def _expand_object_stream(self, stream: Stream) -> None:
        try:
            body = self.decode(stream)
            count, first = int(stream.meta["N"]), int(stream.meta["First"])
        except (KeyError, TypeError, ValueError, DocumentTextError):
            return
        header = _Lexer(body[:first])
        pairs = []
        for _ in range(count):
            num, offset = header.token(), header.token()
            if not isinstance(num, int) or not isinstance(offset, int):
                break
            pairs.append((num, offset))
        for num, offset in pairs:
            if num in self.objects:
                continue
            try:
                self.objects[num] = _Lexer(body, first + offset).value()
            except (ValueError, IndexError, RecursionError):
                continue

    def resolve(self, value, depth: int = 0):
        while isinstance(value, Ref) and depth < 32:
            value = self.objects.get(value.num)
            depth += 1
        return value

    def decode(self, stream: Stream) -> bytes:
        filters = self.resolve(stream.meta.get("Filter"))
        if filters is None:
            filters = []
        elif not isinstance(filters, list):
            filters = [filters]
        data = stream.raw
        for name in filters:
            name = str(self.resolve(name))
            if name in ("FlateDecode", "Fl"):
                try:
                    data = zlib.decompressobj().decompress(data)
                except zlib.error:
                    data = _inflate_lenient(data)
            elif name in ("ASCIIHexDecode", "AHx"):
                hexdigits = re.sub(rb"[^0-9A-Fa-f]", b"", data.split(b">")[0])
                data = bytes.fromhex((hexdigits + b"0" * (len(hexdigits) % 2)).decode())
            elif name in ("ASCII85Decode", "A85"):
                body = data.strip()
                body = body[2:] if body.startswith(b"<~") else body
                data = base64.a85decode(body.split(b"~>")[0], ignorechars=b" \t\r\n")
            else:
                raise DocumentTextError(
                    "unsupported filter"
                )  # images etc.; skipped by callers
        return data

    def pages(self) -> list[dict]:
        root = None
        for value in self.objects.values():
            meta = value.meta if isinstance(value, Stream) else value
            if isinstance(meta, dict) and meta.get("Type") == "Catalog":
                root = meta
        found: list[dict] = []
        if root is not None:
            self._walk_pages(self.resolve(root.get("Pages")), found, set())
        if not found:  # fall back to every page object in file order
            found = [
                v
                for _, v in sorted(self.objects.items())
                if isinstance(v, dict) and v.get("Type") == "Page"
            ]
        return found[:MAX_PDF_PAGES]

    def _walk_pages(self, node, found: list[dict], seen: set[int]) -> None:
        if (
            not isinstance(node, dict)
            or id(node) in seen
            or len(found) >= MAX_PDF_PAGES
        ):
            return
        seen.add(id(node))
        if node.get("Type") == "Page" or ("Kids" not in node and "Contents" in node):
            found.append(node)
            return
        for kid in self.resolve(node.get("Kids")) or []:
            self._walk_pages(self.resolve(kid), found, seen)

    def inherited(self, page: dict, key: str):
        node, hops = page, 0
        while isinstance(node, dict) and hops < 32:
            if key in node:
                return self.resolve(node[key])
            node = self.resolve(node.get("Parent"))
            hops += 1
        return None


def _inflate_lenient(data: bytes) -> bytes:
    """Recover what a truncated or slightly corrupt deflate stream holds."""
    inflater = zlib.decompressobj()
    out = bytearray()
    for index in range(0, len(data), 1024):
        try:
            out += inflater.decompress(data[index : index + 1024])
        except zlib.error:
            break
    return bytes(out)


# ----- PDF: fonts and text ------------------------------------------------------------


@dataclass
class _Font:
    code_width: int = 1
    to_unicode: dict[int, str] = field(default_factory=dict)

    def decode(self, raw: bytes) -> str:
        if not self.to_unicode:
            if self.code_width == 2:
                return ""  # CID font without a map: glyph ids carry no text
            return raw.decode("cp1252", errors="replace")
        width = self.code_width
        chars = []
        for index in range(0, len(raw) - width + 1, width):
            code = int.from_bytes(raw[index : index + width], "big")
            chars.append(self.to_unicode.get(code, ""))
        return "".join(chars)


def _parse_cmap(data: bytes) -> tuple[dict[int, str], int]:
    mapping: dict[int, str] = {}
    width = 1

    def text(hexbytes: bytes) -> str:
        return (
            hexbytes.decode("utf-16-be", errors="ignore")
            if len(hexbytes) % 2 == 0
            else hexbytes.decode("latin-1")
        )

    for block in re.findall(
        rb"begincodespacerange(.*?)endcodespacerange", data, re.DOTALL
    ):
        codes = re.findall(rb"<([0-9A-Fa-f]+)>", block)
        if codes:
            width = max(1, len(codes[0]) // 2)
    for block in re.findall(rb"beginbfchar(.*?)endbfchar", data, re.DOTALL):
        for src, dst in re.findall(rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>", block):
            mapping[int(src, 16)] = text(bytes.fromhex(dst.decode()))
            width = max(width, len(src) // 2)
    for block in re.findall(rb"beginbfrange(.*?)endbfrange", data, re.DOTALL):
        for start, end, dest in re.findall(
            rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]*>|\[[^\]]*\])", block
        ):
            low, high = int(start, 16), int(end, 16)
            width = max(width, len(start) // 2)
            if high - low > 65535:
                continue
            if dest.startswith(b"["):
                for offset, item in enumerate(re.findall(rb"<([0-9A-Fa-f]*)>", dest)):
                    mapping[low + offset] = text(bytes.fromhex(item.decode()))
            else:
                base = bytes.fromhex(dest[1:-1].decode())
                if not base:
                    continue
                prefix, last = (
                    base[:-2] if len(base) >= 2 else b"",
                    int.from_bytes(base[-2:], "big"),
                )
                for offset in range(high - low + 1):
                    value = (
                        prefix + (last + offset).to_bytes(2, "big")
                        if len(base) >= 2
                        else bytes([(base[0] + offset) & 0xFF])
                    )
                    mapping[low + offset] = text(value)
    return mapping, width


class _TextCollector:
    def __init__(self, doc: _PdfDocument):
        self.doc = doc
        self.fonts: dict[int, _Font] = {}
        self.out: list[str] = []
        self.last_y: float | None = None
        self.line_has_text = False

    def font(self, ref_or_dict) -> _Font:
        key = ref_or_dict.num if isinstance(ref_or_dict, Ref) else id(ref_or_dict)
        if key in self.fonts:
            return self.fonts[key]
        meta = self.doc.resolve(ref_or_dict)
        font = _Font()
        if isinstance(meta, dict):
            if meta.get("Subtype") == "Type0":
                font.code_width = 2
            cmap = self.doc.resolve(meta.get("ToUnicode"))
            if isinstance(cmap, Stream):
                try:
                    font.to_unicode, width = _parse_cmap(self.doc.decode(cmap))
                    font.code_width = max(
                        font.code_width if meta.get("Subtype") == "Type0" else 1, width
                    )
                except DocumentTextError:
                    pass
        self.fonts[key] = font
        return font

    def newline(self) -> None:
        if self.line_has_text:
            self.out.append("\n")
            self.line_has_text = False

    def emit(self, text: str) -> None:
        if text:
            self.out.append(text)
            self.line_has_text = True

    def move_to(self, y: float) -> None:
        if self.last_y is not None and abs(y - self.last_y) > 1:
            self.newline()
        self.last_y = y

    def run(self, content: bytes, resources, depth: int = 0) -> None:
        resources = self.doc.resolve(resources) if resources is not None else {}
        resources = resources if isinstance(resources, dict) else {}
        font_dict = self.doc.resolve(resources.get("Font")) or {}
        xobjects = self.doc.resolve(resources.get("XObject")) or {}
        lexer = _Lexer(content)
        operands: list = []
        font = _Font()
        line_y = 0.0
        leading = 0.0
        while True:
            try:
                tok = lexer.token()
            except (ValueError, IndexError):
                break
            if tok is None:
                break
            if not isinstance(tok, tuple) or tok[1] in (b"[", b"<<"):
                try:
                    operands.append(lexer._complete(tok))
                except (ValueError, IndexError, RecursionError):
                    break
                continue
            op = tok[1]
            if op == b"BI":  # inline image: skip binary data up to EI
                end = re.compile(rb"\sEI(\s|$)").search(content, lexer.pos)
                lexer.pos = end.end() if end else len(content)
            elif op == b"Tf" and operands:
                name = operands[0] if len(operands) < 2 else operands[-2]
                if isinstance(font_dict, dict) and str(name) in font_dict:
                    font = self.font(font_dict[str(name)])
            elif op == b"BT":
                line_y = 0.0
            elif op in (b"Td", b"TD") and len(operands) >= 2:
                ty = operands[-1] if isinstance(operands[-1], (int, float)) else 0
                if op == b"TD":
                    leading = -ty
                line_y += ty
                self.move_to(line_y)
            elif op == b"Tm" and len(operands) >= 6:
                ty = operands[-1] if isinstance(operands[-1], (int, float)) else 0
                line_y = ty
                self.move_to(line_y)
            elif op == b"TL" and operands:
                leading = (
                    operands[-1] if isinstance(operands[-1], (int, float)) else leading
                )
            elif op == b"T*":
                line_y -= leading or 1
                self.newline()
                self.last_y = line_y
            elif op == b"Tj" and operands and isinstance(operands[-1], bytes):
                self.emit(font.decode(operands[-1]))
            elif op in (b"'", b'"') and operands and isinstance(operands[-1], bytes):
                self.newline()
                self.emit(font.decode(operands[-1]))
            elif op == b"TJ" and operands and isinstance(operands[-1], list):
                parts = []
                for item in operands[-1]:
                    if isinstance(item, bytes):
                        parts.append(font.decode(item))
                    elif (
                        isinstance(item, (int, float))
                        and item < -180
                        and parts
                        and not parts[-1].endswith(" ")
                    ):
                        parts.append(" ")
                self.emit("".join(parts))
            elif op == b"Do" and operands and depth < 4 and isinstance(xobjects, dict):
                xobject = self.doc.resolve(xobjects.get(str(operands[-1])))
                if (
                    isinstance(xobject, Stream)
                    and xobject.meta.get("Subtype") == "Form"
                ):
                    try:
                        body = self.doc.decode(xobject)
                    except DocumentTextError:
                        body = b""
                    self.run(body, xobject.meta.get("Resources", resources), depth + 1)
            operands = []


def pdf_text(data: bytes) -> str:
    if not data.startswith(b"%PDF-") and b"%PDF-" not in data[:1024]:
        raise DocumentTextError("This file is not a valid PDF.")
    if re.search(rb"/Encrypt\s", data):
        raise DocumentTextError(
            "This PDF is password-protected. Remove the password and upload it again."
        )
    doc = _PdfDocument(data)
    pages = doc.pages()
    if not pages:
        raise DocumentTextError(
            "This PDF could not be read. Try saving it again, or paste the script."
        )
    page_texts = []
    for page in pages:
        collector = _TextCollector(doc)
        contents = doc.resolve(page.get("Contents"))
        streams = contents if isinstance(contents, list) else [contents]
        body = b""
        for item in streams:
            stream = doc.resolve(item)
            if isinstance(stream, Stream):
                try:
                    body += doc.decode(stream) + b"\n"
                except DocumentTextError:
                    continue
        collector.run(body, doc.inherited(page, "Resources"))
        page_texts.append("".join(collector.out))
    return "\n\n".join(page_texts)
