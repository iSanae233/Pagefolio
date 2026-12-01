import Foundation
import PDFKit
import Vision
import ImageIO

struct Section: Codable {
    let label: String
    let text: String
}

struct Extracted: Codable {
    let sections: [Section]
    let truncated: Bool
}

enum ExtractionError: Error { case unreadable, unsupported }

func extract(_ kind: String, _ url: URL) throws -> Extracted {
    let limit = 120_000
    var remaining = limit
    var sections: [Section] = []
    var truncated = false
    func add(_ label: String, _ text: String) {
        let prefix = String(text.prefix(remaining))
        if !prefix.isEmpty { sections.append(Section(label: label, text: prefix)) }
        remaining -= prefix.count
        if prefix.count < text.count { truncated = true }
    }
    if kind == "pdf" {
        guard let pdf = PDFDocument(url: url), !pdf.isLocked else { throw ExtractionError.unreadable }
        for index in 0..<min(pdf.pageCount, 1500) {
            if remaining <= 0 { truncated = true; break }
            if let page = pdf.page(at: index), let text = page.string {
                add("Page \(index + 1)", text)
            }
        }
        if pdf.pageCount > 1500 { truncated = true }
    } else if kind == "image" {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int,
              width > 0, height > 0, width <= 12000, height <= 12000, width * height <= 40_000_000
        else { throw ExtractionError.unreadable }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        if #available(macOS 13.0, *) { request.recognitionLanguages = ["zh-Hans", "en-US"] }
        else { request.recognitionLanguages = ["en-US"] }
        try VNImageRequestHandler(url: url, options: [:]).perform([request])
        add("OCR", (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n"))
    } else { throw ExtractionError.unsupported }
    return Extracted(sections: sections, truncated: truncated)
}

do {
    guard CommandLine.arguments.count == 3 else { throw ExtractionError.unsupported }
    let result = try extract(CommandLine.arguments[1], URL(fileURLWithPath: CommandLine.arguments[2]))
    FileHandle.standardOutput.write(try JSONEncoder().encode(result))
} catch {
    FileHandle.standardError.write(Data("Document could not be read.\n".utf8))
    exit(1)
}
