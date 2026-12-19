import {multiresolution} from './multiresolution.js';
import {renderCinema} from './cinema-render.js';

let analysis;
self.onmessage = ({data}) => {
  if (data.recording) {
    analysis = multiresolution(data.recording);
    self.postMessage({analyzed: true});
    return;
  }
  const {pixels, highlights} = renderCinema(analysis, data);
  const buffers = [pixels.buffer];
  if (highlights) buffers.push(highlights.buffer);
  self.postMessage({pixels, highlights}, buffers);
};
