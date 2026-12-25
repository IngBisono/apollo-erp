// @vitest-environment jsdom

import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { AuthGateway } from "../src/app/auth-gateway";
import { createBusinessQueryClient } from "../src/app/query-client";

function Holder({ read }: { read: () => Promise<string> }) {
  return <p>{useQuery({ queryKey: ["holder"], queryFn: read }).data}</p>;
}

it("reads a screen again when it is opened a second time, so another person's change is seen", async () => {
  const client = createBusinessQueryClient({
    onCacheClear: () => () => {},
  } as unknown as AuthGateway);
  const read = vi.fn().mockResolvedValueOnce("Elena Navarro").mockResolvedValue("Elena Gil");
  const open = () =>
    render(
      <QueryClientProvider client={client}>
        <Holder read={read} />
      </QueryClientProvider>,
    );
  const first = open();
  await screen.findByText("Elena Navarro");
  first.unmount();
  open();
  expect(await screen.findByText("Elena Gil")).toBeTruthy();
});
