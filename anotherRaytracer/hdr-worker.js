import {decodeHDR} from './rgbe.js';
self.onmessage = async ({data: file}) => {
  try {
    const map = decodeHDR(new Uint8Array(await file.arrayBuffer()));
    self.postMessage(map, {transfer: [map.data.buffer]});
  } catch (error) {
    self.postMessage({error: String(error)});
  }
};
