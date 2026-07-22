export function suggestSubtasksHeuristic(title: string, description: string = ""): string[] {
  const t = title.toLowerCase() + " " + description.toLowerCase();
  const list: string[] = [];

  if (t.includes("auth") || t.includes("login") || t.includes("registration") || t.includes("oauth")) {
    list.push(
      "Design database schema for user credentials & session tokens",
      "Implement user signup and login API endpoints with password hashing",
      "Create frontend login and signup forms with client-side validation",
      "Add authorization middleware / token verification on protected routes",
      "Write unit and integration tests for authentication flows"
    );
  } else if (t.includes("stripe") || t.includes("payment") || t.includes("billing") || t.includes("checkout")) {
    list.push(
      "Configure Stripe developer account & API keys in env settings",
      "Implement backend endpoint to create a PaymentIntent",
      "Integrate Stripe Elements (Card element) on frontend checkout page",
      "Implement Stripe webhook endpoint to handle invoice/payment events",
      "Test payment flow using Stripe test card numbers"
    );
  } else if (t.includes("database") || t.includes("postgres") || t.includes("sql") || t.includes("schema") || t.includes("migration")) {
    list.push(
      "Design entity relationship diagram (ERD) for new tables",
      "Write SQL migration scripts / schema definition files",
      "Run migrations and verify database connection",
      "Implement repository pattern or database client helper functions",
      "Seed database with dummy data for local development"
    );
  } else if (t.includes("ui") || t.includes("design") || t.includes("figma") || t.includes("component") || t.includes("page")) {
    list.push(
      "Review Figma wireframes and design system components",
      "Develop responsive UI layout with semantic HTML elements",
      "Apply custom styling (colors, typography, transitions)",
      "Implement interactive elements and hover/focus states",
      "Verify responsive behavior on mobile and tablet viewport sizes"
    );
  } else if (t.includes("bug") || t.includes("fix") || t.includes("issue") || t.includes("error") || t.includes("crash")) {
    list.push(
      "Reproduce the issue in the local environment",
      "Inspect logs and find root cause of the error",
      "Write regression test to verify bug presence",
      "Apply code fix resolving the issue",
      "Re-run test suite to ensure no new regressions were introduced"
    );
  } else if (t.includes("test") || t.includes("jest") || t.includes("cypress") || t.includes("unit")) {
    list.push(
      "Set up test environment and mock external service calls",
      "Write unit tests for utility functions and hooks",
      "Write integration tests for core backend routes or user flows",
      "Check code coverage report to identify untested paths",
      "Configure CI pipeline to run tests automatically on push"
    );
  } else if (t.includes("deploy") || t.includes("docker") || t.includes("ci/cd") || t.includes("pipeline") || t.includes("aws")) {
    list.push(
      "Write Dockerfile / Docker Compose configurations",
      "Configure environment variables and secret management on hosting platform",
      "Set up CI/CD pipeline configuration (e.g. GitHub Actions)",
      "Trigger a test deployment to staging environment",
      "Verify production logs and SSL/HTTPS settings"
    );
  } else if (t.includes("write") || t.includes("blog") || t.includes("post") || t.includes("documentation") || t.includes("readme")) {
    list.push(
      "Research the main topic and draft outline structure",
      "Write the initial draft copy focusing on clarity and value",
      "Add relevant screenshots, code blocks, or diagrams",
      "Perform spelling, grammar, and formatting review",
      "Publish content and update main site links"
    );
  } else {
    list.push(
      "Research requirements and design implementation plan",
      "Implement core logic and base structures",
      "Refine interface and user experience styling",
      "Add tests and verify correctness under edge cases",
      "Document code changes and prepare for merge"
    );
  }

  return list;
}
