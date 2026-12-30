// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockAuth = vi.fn();
const mockRedirect = vi.fn((url: string): never => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

vi.mock("@/server/auth", () => ({
  auth: () => mockAuth(),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => mockRedirect(url),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("next-auth/react", () => ({
  signIn: vi.fn(),
}));

import LoginPage from "@/app/login/page";

describe("LoginPage server-side redirect", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("redirects already-authenticated users server-side to /dashboard", async () => {
    mockAuth.mockResolvedValue({
      user: { id: "acct_syn_1", email: "alex.synthetic@dozync.local", name: "Alex", role: "PATIENT" },
    });

    await expect(LoginPage()).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(mockRedirect).toHaveBeenCalledWith("/dashboard");
  });

  it("renders the sign-in form for unauthenticated visitors", async () => {
    mockAuth.mockResolvedValue(null);

    const element = await LoginPage();
    render(element);

    expect(screen.getByRole("heading", { name: "Sign in to Dozync" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
