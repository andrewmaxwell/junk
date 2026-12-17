import {hdrJpeg} from './hdr-jpeg.js';
import {hdrPng} from './hdr-png.js';
self.onmessage = async ({data: {jpeg, pixels, width, height, bytesPerRow}}) => {
  try {
    self.postMessage({
      blob: await (jpeg ? hdrJpeg : hdrPng)(
        new Uint16Array(pixels),
        width,
        height,
        bytesPerRow,
      ),
    });
  } catch (error) {
    self.postMessage({error: String(error)});
  }
};
