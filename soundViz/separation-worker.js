import {separate, field, LONG, SHORT, STEP, HOP} from './separation.js';

self.onmessage = ({data}) => {
  const result = separate(data);
  result.attacks = field(result.transient, SHORT, STEP);
  result.residual = field(result.noise, LONG, HOP);
  self.postMessage(
    result,
    Object.values(result)
      .filter(ArrayBuffer.isView)
      .map((a) => a.buffer),
  );
};
