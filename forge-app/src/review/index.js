// Workstream C entry point. The lead wires this into src/index.js, e.g.
//   export { reviewHandler } from './review';
// and manifest function `review-resolver` → handler `index.reviewHandler`.
import { definitions } from './resolver.js';

export const reviewHandler = definitions;
