// Draw masks on the screenshot without changing page geometry. Never inspect or log values.
export const privateElements = [
  // Live locators resolve against every mounted window, including recycled rows.
  ':is([data-index],[data-chaos-row],[aria-rowindex],[role="row"],tr,li,[role="listitem"]) :is(img,svg image,canvas,[data-avatar],[class*="avatar" i],[style*="background" i][style*="url(" i])',
  "input",
  "textarea",
  "[contenteditable=true]",
  "[data-chaos-private]",
  "[autocomplete]",
  "[data-slot*=avatar i]",
  "[class*=avatar i] img",
  "img[class*=avatar i]",
  "header img",
  ':is([data-index],[data-chaos-row],[aria-rowindex],[role="row"],tr) [style*="background-image" i]',
  '[role="banner"] img',
  '[data-tour="user-actions"] img',
  "img[alt*=profile i]",
  "img[alt*=avatar i]",
  "img[src*=avatar i]",
  'a[href^="mailto:" i]',
  'a[href^="tel:" i]',
  "[data-sensitive]",
  "[data-private]",
].join(",");
