"""Local parser tests. Set PAGEFOLIO_EXTRACTOR to a built Swift helper."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path


def sample_pdf(file):
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length 58 >>\nstream\nBT /F1 18 Tf 72 700 Td (First page of sample) Tj ET\nendstream",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>",
        b"<< /Length 59 >>\nstream\nBT /F1 18 Tf 72 700 Td (Second page of sample) Tj ET\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    result = b"%PDF-1.4\n"
    offsets = [0]
    for i, obj in enumerate(objects, 1):
        if b"stream\n" in obj:
            data = obj.split(b"stream\n", 1)[1].split(b"endstream", 1)[0]
            obj = b"<< /Length " + str(len(data)).encode() + b" >>\nstream\n" + data + b"endstream"
        offsets.append(len(result))
        result += str(i).encode() + b" 0 obj\n" + obj + b"\nendobj\n"
    start = len(result)
    result += b"xref\n0 8\n0000000000 65535 f \n"
    result += b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets[1:])
    result += f"trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode()
    file.write_bytes(result)


@unittest.skipUnless(os.environ.get("PAGEFOLIO_EXTRACTOR"), "Build the optional local parser first")
class MediaTests(unittest.TestCase):
    def parse(self, kind, path):
        return json.loads(subprocess.check_output([os.environ["PAGEFOLIO_EXTRACTOR"], kind, str(path)], timeout=90))

    def test_pdf_pages(self):
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / "sample.pdf"
            sample_pdf(file)
            result = self.parse("pdf", file)
            self.assertEqual([x["label"] for x in result["sections"]], ["Page 1", "Page 2"])
            self.assertIn("First page of sample", result["sections"][0]["text"])
            self.assertIn("Second page of sample", result["sections"][1]["text"])

    @unittest.skipUnless(os.environ.get("PAGEFOLIO_OCR_FIXTURE"), "Provide a synthetic Chrome screenshot")
    def test_ocr(self):
        result = self.parse("image", Path(os.environ["PAGEFOLIO_OCR_FIXTURE"]))
        self.assertIn("Settings", result["sections"][0]["text"])
