/** What ends up in the program, as Git paths. A change to anything else, or to
 * a test, leaves the program as it was. */
export const PROGRAM_SOURCES = [
  "cmd", "internal", "web", "go.mod", "go.sum",
  ":(exclude,glob)**/*_test.go",
  ":(exclude)web/e2e",
  ":(exclude)web/playwright.config.ts",
  ":(exclude,glob)web/**/*.test.ts",
  ":(exclude,glob)web/**/*.test.tsx",
];
