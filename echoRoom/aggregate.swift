// Make (or remove) one 4-channel output device out of the headphone jack (the Logitech
// speakers, channels 1-2) and the MacBook's own speakers (channels 3-4), so record.py can tick
// all four from one stream with one clock.
//
// usage: swift aggregate.swift create | remove | list
// It shows up in Audio MIDI Setup as "EchoRoom" and stays until removed.

import CoreAudio
import Foundation

let aggUID = "echoroom.aggregate"
let parts = ["External Headphones", "MacBook Pro Speakers"]  // the first one sets the clock

func prop<T>(_ id: AudioObjectID, _ sel: AudioObjectPropertySelector, _ value: inout T,
             scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> OSStatus {
  var addr = AudioObjectPropertyAddress(mSelector: sel, mScope: scope, mElement: kAudioObjectPropertyElementMain)
  var size = UInt32(MemoryLayout<T>.size)
  return AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &value)
}

func devices() -> [(id: AudioObjectID, name: String, uid: String)] {
  var addr = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDevices,
                                        mScope: kAudioObjectPropertyScopeGlobal,
                                        mElement: kAudioObjectPropertyElementMain)
  var size: UInt32 = 0
  AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size)
  var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &ids)
  return ids.map { id in
    var name: CFString = "" as CFString
    var uid: CFString = "" as CFString
    _ = prop(id, kAudioObjectPropertyName, &name)
    _ = prop(id, kAudioDevicePropertyDeviceUID, &uid)
    return (id, name as String, uid as String)
  }
}

let cmd = CommandLine.arguments.dropFirst().first ?? "list"
let all = devices()

switch cmd {
case "list":
  for d in all { print("\(d.id)\t\(d.name)\t\(d.uid)") }
case "remove":
  guard let d = all.first(where: { $0.uid == aggUID }) else { print("no EchoRoom device"); exit(0) }
  let err = AudioHardwareDestroyAggregateDevice(d.id)
  print(err == noErr ? "removed EchoRoom" : "failed: \(err)")
case "create":
  if all.contains(where: { $0.uid == aggUID }) { print("EchoRoom exists already"); exit(0) }
  var subs: [[String: Any]] = []
  for (i, name) in parts.enumerated() {
    guard let d = all.first(where: { $0.name == name }) else { print("can't find \(name)"); exit(1) }
    subs.append([kAudioSubDeviceUIDKey: d.uid, kAudioSubDeviceDriftCompensationKey: i == 0 ? 0 : 1])
  }
  let desc: [String: Any] = [
    kAudioAggregateDeviceNameKey: "EchoRoom",
    kAudioAggregateDeviceUIDKey: aggUID,
    kAudioAggregateDeviceSubDeviceListKey: subs,
    kAudioAggregateDeviceMainSubDeviceKey: subs[0][kAudioSubDeviceUIDKey]!,
    kAudioAggregateDeviceIsPrivateKey: 0,
  ]
  var id: AudioObjectID = 0
  let err = AudioHardwareCreateAggregateDevice(desc as CFDictionary, &id)
  print(err == noErr ? "created EchoRoom (device \(id))" : "failed: \(err)")
default:
  print("usage: swift aggregate.swift create | remove | list")
}
