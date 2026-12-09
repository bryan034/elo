"""Pure document readers. Executed in a resource-bounded child process."""
from io import BytesIO
from zipfile import ZipFile
from defusedxml import ElementTree
from defusedxml.common import DefusedXmlException
from pypdf import PdfReader
from app.schemas.preview import MAX_FILE, MAX_FILE_MIB, MAX_TEXT

FIRST_PRINTABLE = ' '
MAX_PDF_PAGES = 100

MAX_DOCX_ENTRIES = 1000
MAX_DOCX_EXPANDED_BYTES = 32 * 1024 * 1024


def validate_text(text, *, max_text=MAX_TEXT):
    if not text.strip():
        raise ValueError('We couldn’t find any readable text. Paste the description or choose another file; scanned PDFs aren’t supported yet.')
    if len(text) > max_text:
        raise ValueError(f'The preview exceeds {max_text:,} characters. Paste just one job description instead; nothing was truncated.')
    return text


def document_text(data, extension):
    if not data or len(data) > MAX_FILE:
        raise ValueError(f'Choose a file that isn’t empty and is under {MAX_FILE_MIB} MB.')
    notices = ['Check the extracted text, especially bullet lists, tables and page order. This preview is temporary.']
    if extension == '.txt':
        try:
            text = data.decode('utf-8-sig')
        except UnicodeDecodeError as exc:
            raise ValueError('We couldn’t read this text file. Save it again as plain text, or paste the description.') from exc
        if any(c < FIRST_PRINTABLE and c not in '\n\r\t' for c in text):
            raise ValueError('We couldn’t read this file. Choose a PDF, Word or text file.')
    elif extension == '.pdf':
        if not data.startswith(b'%PDF-'):
            raise ValueError('This file doesn’t look like a PDF. Try exporting it again.')
        try:
            reader = PdfReader(BytesIO(data), strict=True)
            if reader.is_encrypted:
                raise ValueError('Password-protected PDFs can’t be read. Upload an unlocked copy or paste the text.')
            if len(reader.pages) > MAX_PDF_PAGES:
                raise ValueError('Choose a document with at most 100 pages.')
            pages = []
            for page in reader.pages:
                pages.append(page.extract_text() or '')
                if sum(map(len, pages)) > MAX_TEXT:
                    raise ValueError('The preview exceeds 20,000 characters. Paste just one job description instead.')
            text = '\n\n'.join(pages)
            if any(not page.strip() for page in pages):
                notices.append('Some PDF pages have no readable text and may be scanned. Check for missing content.')
        except ValueError:
            raise
        except Exception as exc:
            raise ValueError('This PDF could not be read. Try another file or paste the description.') from exc
    elif extension == '.docx':
        try:
            with ZipFile(BytesIO(data)) as archive:
                info = archive.infolist()
                names = set(archive.namelist())
                if len(info) > MAX_DOCX_ENTRIES or sum(i.file_size for i in info) > MAX_DOCX_EXPANDED_BYTES:
                    raise ValueError('This Word document is too big to read. Paste the description instead.')
                if any(i.flag_bits & 1 for i in info) or any('vbaproject' in n.lower() for n in names):
                    raise ValueError('Password-protected or macro-enabled documents can’t be read. Upload a plain copy.')
                if not {'[Content_Types].xml', 'word/document.xml'} <= names:
                    raise ValueError('This file doesn’t look like a Word document. Try saving it again as .docx or as a PDF.')
                root = ElementTree.fromstring(archive.read('word/document.xml'))
                w = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
                paragraphs = []
                for paragraph in root.iter(w + 'p'):
                    parts = []
                    for item in paragraph.iter():
                        if item.tag == w + 't': parts.append(item.text or '')
                        elif item.tag == w + 'tab': parts.append('\t')
                        elif item.tag in {w + 'br', w + 'cr'}: parts.append('\n')
                    prefix = '• ' if paragraph.find('.//' + w + 'numPr') is not None else ''
                    paragraphs.append(prefix + ''.join(parts))
                text = '\n'.join(paragraphs)
        except DefusedXmlException as exc:
            raise ValueError('This Word document couldn’t be read. Paste the description instead.') from exc
        except ValueError:
            raise
        except Exception as exc:
            raise ValueError('This Word document couldn’t be read. Try another file or paste the description.') from exc
    else:
        raise ValueError('Choose a PDF, Word or text file.')
    return {'text': validate_text(text), 'notices': notices}
