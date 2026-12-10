// Runs Apple's Object Capture (RealityKit PhotogrammetrySession) on a folder of frames.
// Usage: swift photogrammetry.swift <framesDir> <outDir> [preview|reduced|medium|full|raw]
// With a directory as the output, RealityKit writes an OBJ + MTL + textures there.
import Foundation
import RealityKit

let args = CommandLine.arguments
guard args.count >= 3 else {
  print("usage: photogrammetry.swift <framesDir> <outDir> [detail]")
  exit(1)
}
let input = URL(fileURLWithPath: args[1], isDirectory: true)
let output = URL(fileURLWithPath: args[2], isDirectory: true)
try? FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)

let details: [String: PhotogrammetrySession.Request.Detail] = [
  "preview": .preview, "reduced": .reduced, "medium": .medium, "full": .full, "raw": .raw,
]
let detail = details[args.count > 3 ? args[3] : "full"] ?? .full

var config = PhotogrammetrySession.Configuration()
config.sampleOrdering = .sequential
config.featureSensitivity = .high
config.isObjectMaskingEnabled = true

let session = try PhotogrammetrySession(input: input, configuration: config)

Task {
  for try await out in session.outputs {
    switch out {
    case .requestProgress(_, let f):
      print(String(format: "progress %.0f%%", f * 100))
    case .requestComplete(_, let r):
      print("complete: \(r)")
    case .requestError(_, let e):
      print("error: \(e)")
    case .invalidSample(let id, let reason):
      print("invalid sample \(id): \(reason)")
    case .skippedSample(let id):
      print("skipped sample \(id)")
    case .processingComplete:
      print("done")
      exit(0)
    default:
      break
    }
  }
}
try session.process(requests: [.modelFile(url: output, detail: detail)])
RunLoop.main.run()
