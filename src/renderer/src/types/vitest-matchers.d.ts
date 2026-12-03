// Test-only typings: the jest-dom matchers that tests/renderer.setup.ts installs (toBeInTheDocument, ...)
// come with @vitest/browser/context. A renderer test file used to pull this in via a triple-slash
// reference; keep it here so the type check does not depend on any particular test file.
/// <reference types="@vitest/browser/context" />
