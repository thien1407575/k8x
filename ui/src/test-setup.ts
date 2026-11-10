import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// Vitest runs without `globals`, so React Testing Library cannot register
// its automatic cleanup — do it explicitly to avoid DOM leaking across tests.
afterEach(() => {
  cleanup();
});
