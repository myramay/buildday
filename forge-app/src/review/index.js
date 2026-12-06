// Workstream C entry point. The lead wires this into src/index.js, e.g.
//   export { reviewHandler } from './review';
// and manifest function `review-resolver` → handler `index.reviewHandler`.
import { definitions, dashboardDefinitions } from './resolver.js';

// function `review-resolver` (issue panel) and `dashboard-resolver` (global page).
export const reviewHandler = definitions;
export const dashboardHandler = dashboardDefinitions;
