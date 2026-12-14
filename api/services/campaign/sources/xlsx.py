"""Read the first worksheet from an Excel .xlsx campaign contact file."""

import re
from io import BytesIO
from posixpath import normpath
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

import httpx
from loguru import logger

from api.services.campaign.sources.csv import CSVSyncService
from api.services.storage import storage_fs

MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
DOC_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
MAX_UNCOMPRESSED_SIZE = 50 * 1024 * 1024
CELL_REFERENCE = re.compile(r"([A-Z]+)")


def _column_index(reference: str) -> int:
    match = CELL_REFERENCE.match(reference)
    if not match:
        raise ValueError("Workbook contains a cell with an invalid reference")

    index = 0
    for char in match.group(1):
        index = index * 26 + ord(char) - ord("A") + 1
    return index - 1


def parse_xlsx(data: bytes) -> list[list[str]]:
    """Extract cell values from the workbook's first visible worksheet."""
    try:
        with ZipFile(BytesIO(data)) as workbook:
            entries = workbook.infolist()
            if (
                len(entries) > 10_000
                or sum(entry.file_size for entry in entries) > MAX_UNCOMPRESSED_SIZE
            ):
                raise ValueError("Excel file is too large to process")

            workbook_xml = ET.fromstring(workbook.read("xl/workbook.xml"))
            sheet = workbook_xml.find(f".//{{{MAIN_NS}}}sheet")
            if sheet is None:
                raise ValueError("Excel workbook does not contain a worksheet")

            relationship_id = sheet.attrib.get(f"{{{DOC_REL_NS}}}id")
            relationships = ET.fromstring(workbook.read("xl/_rels/workbook.xml.rels"))
            target = next(
                (
                    rel.attrib.get("Target", "")
                    for rel in relationships.findall(
                        f"{{{PACKAGE_REL_NS}}}Relationship"
                    )
                    if rel.attrib.get("Id") == relationship_id
                    and rel.attrib.get("TargetMode") != "External"
                ),
                None,
            )
            if not target:
                raise ValueError("Excel workbook worksheet reference is invalid")

            if target.startswith("/"):
                sheet_path = normpath(target.lstrip("/"))
            else:
                sheet_path = normpath(f"xl/{target}")
            if not sheet_path.startswith("xl/") or ".." in sheet_path.split("/"):
                raise ValueError("Excel workbook worksheet path is invalid")

            shared_strings: list[str] = []
            try:
                strings_xml = ET.fromstring(workbook.read("xl/sharedStrings.xml"))
                for item in strings_xml.findall(f"{{{MAIN_NS}}}si"):
                    shared_strings.append(
                        "".join(
                            text.text or "" for text in item.iter(f"{{{MAIN_NS}}}t")
                        )
                    )
            except KeyError:
                pass

            sheet_xml = ET.fromstring(workbook.read(sheet_path))
            result: list[list[str]] = []
            for row in sheet_xml.findall(f".//{{{MAIN_NS}}}sheetData/{{{MAIN_NS}}}row"):
                cells: dict[int, str] = {}
                for cell in row.findall(f"{{{MAIN_NS}}}c"):
                    column = _column_index(cell.attrib.get("r", ""))
                    cell_type = cell.attrib.get("t")
                    if cell_type == "inlineStr":
                        value = "".join(
                            text.text or "" for text in cell.iter(f"{{{MAIN_NS}}}t")
                        )
                    else:
                        value_node = cell.find(f"{{{MAIN_NS}}}v")
                        value = value_node.text if value_node is not None else ""
                        if cell_type == "s" and value:
                            try:
                                value = shared_strings[int(value)]
                            except (IndexError, ValueError):
                                raise ValueError(
                                    "Excel workbook has an invalid shared string"
                                )
                    cells[column] = value or ""

                if cells:
                    result.append(
                        [cells.get(index, "") for index in range(max(cells) + 1)]
                    )

            return result
    except BadZipFile as exc:
        raise ValueError("Invalid Excel workbook") from exc
    except ET.ParseError as exc:
        raise ValueError("Excel workbook contains invalid XML") from exc
    except KeyError as exc:
        raise ValueError("Excel workbook is missing required data") from exc


class XLSXSyncService(CSVSyncService):
    """Campaign source service for Excel workbooks."""

    async def _fetch_csv_data(self, file_key: str) -> list[list[str]]:
        signed_url = await storage_fs.aget_signed_url(
            file_key, expiration=3600, use_internal_endpoint=True
        )
        if not signed_url:
            raise ValueError(f"Failed to access Excel file: {file_key}")

        async with httpx.AsyncClient() as client:
            try:
                response = await client.get(signed_url)
                response.raise_for_status()
            except httpx.HTTPError as exc:
                logger.error("Failed to download Excel file: {}", exc)
                raise ValueError("Failed to download Excel file from storage") from exc

        return parse_xlsx(response.content)
