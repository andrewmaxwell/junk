import {
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
} from 'obscenity';

const MAX_LENGTH = 13;
const DEFAULT = 'Ninja';

const profanity = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
});

// What to call someone on the leader boards. Anything rude becomes a plain ninja.
export const cleanName = (name) => {
  const clean = String(name ?? '')
    .replace(/[\p{C}\p{Z}]+/gu, ' ') // control characters, invisible ones and odd spaces
    .trim()
    .slice(0, MAX_LENGTH)
    .trim();
  return clean && !profanity.hasMatch(clean) ? clean : DEFAULT;
};
