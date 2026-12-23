# Wireless mics (Shure SLX-D)

Five receivers are on the LAN, all on group 1 frequencies. They can only be reached through Shure's apps (ESTA/ACN protocol; TCP 2202 is closed).

| Receiver | Address | Band | Channels |
| --- | --- | --- | --- |
| SLXD4+ | 10.0.0.195 | G57 | Pastor |
| SLXD4D | 10.0.0.158 | G58 | 3 Ryan, 4 White |
| SLXD4D | 10.0.0.156 | G58 | 5 Blue, 6 Red |
| SLXD4D | 10.0.0.197 | G58 | 7Yellow, 8Orange |
| SLXD4D | 10.0.0.180 | G58 | 9Guitar, 10Violin |

10.0.0.101 and .102 are Epson projectors.

## Shure's apps

- Wireless Workbench and Shure Update Utility (SUU) fight over discovery: only one sees the receivers at a time, so quit one before using the other.
- SUU's network interface must be en0. Its log is in `~/Documents/Shure/LogFiles/SUULog_*`.
- Both apps ignore background clicks, so driving them needs full-screen control.
- Workbench can't show a transmitter's firmware version. The transmitter's own About screen does.

## Firmware (updated 2026-11-30 to the February 2026 release)

- SLXD4+ receiver: 2.0.38.9 (from 2.0.25.1, which Workbench 7.9 rejected). SLXD4D receivers: 1.4.7.0 (from 1.1.2.0). Names and frequencies survived. Andrew picked the February release over one released that same day.
- The SLXD2 handhelds were updated over IR from the SLXD4D receivers, which host transmitter firmware 1.4.7.0 (Device Configuration → Advanced Options → Tx Firmware Update).
- **The Pastor pack stays on 2.0.25.2 for now.** It's an SLXD1+ (SN 6FA12609886) and links fine with the receiver, since both are 2.0.
  - SUU 2.8.18 can only put legacy SLX-D transmitter firmware on an SLXD4+. That legacy file (SLX-DTx 1.4.7.0) was sent to it on 2026-11-30, so updating the pack fails with "Fail Firmware Mismatch" (before that, "No hosted firmware"). It's harmless: only a legacy SLXD1 or SLXD2 would use it.
  - The band isn't the problem. G57 is the receiver's native SLX-D+ band; G58, H55 and J52 are the legacy ones it can switch to.
  - Next step: ask Shure support how to get the SLXD1+ firmware (downloaded as 2.0.38.3, "SLXDeTx-REV2") onto the receiver.
