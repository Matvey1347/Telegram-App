import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PromoLinkReplace } from "./promo-link-replace";
import type { ReusablePromoPost } from "./promo-invite-template";

const post: ReusablePromoPost = {
  text: "Join https://old.com and [chat](t.me/old)",
  plainText: null,
  formattedHtml: null,
  imageUrls: [],
  buttonRows: [[{ text: "Go", url: "https://old.com", style: "default" }]],
};

function Controlled({
  onChange,
  initial = post,
}: {
  onChange: (post: ReusablePromoPost) => void;
  initial?: ReusablePromoPost;
}) {
  const [current, setCurrent] = useState(initial);
  return (
    <PromoLinkReplace
      post={current}
      onChange={(next) => {
        setCurrent(next);
        onChange(next);
      }}
    />
  );
}

async function type(value: string) {
  await userEvent.type(screen.getByPlaceholderText("https://t.me/+invite"), value);
}

describe("PromoLinkReplace", () => {
  it("replaces every link of the post with the typed link and reports the count", async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    await type("t.me/+fresh");
    await userEvent.click(screen.getByRole("button", { name: "Replace link" }));
    const next = onChange.mock.calls[0][0] as ReusablePromoPost;
    expect(next.text).toBe(
      "Join https://t.me/+fresh and [chat](https://t.me/+fresh)",
    );
    expect(next.buttonRows[0][0].url).toBe("https://t.me/+fresh");
    expect(screen.getByRole("status")).toHaveTextContent("Replaced links: 3");
  });

  it("undoes the last replacement with the previous post", async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    await type("https://new.com");
    await userEvent.click(screen.getByRole("button", { name: "Replace link" }));
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onChange).toHaveBeenLastCalledWith(post);
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("rejects an invalid link without changing the post", async () => {
    const onChange = vi.fn();
    render(<PromoLinkReplace post={post} onChange={onChange} />);
    await type("not a link");
    await userEvent.click(screen.getByRole("button", { name: "Replace link" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("valid http(s) link");
  });

  it("says so when the post has no links and keeps it unchanged", async () => {
    const onChange = vi.fn();
    render(
      <PromoLinkReplace
        post={{ ...post, text: "No links", buttonRows: [] }}
        onChange={onChange}
      />,
    );
    await type("https://new.com");
    await userEvent.click(screen.getByRole("button", { name: "Replace link" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("no links to replace");
  });

  it("keeps Undo after a rejected link and hides it once the post is edited", async () => {
    function Harness() {
      const [current, setCurrent] = useState(post);
      return (
        <>
          <PromoLinkReplace post={current} onChange={setCurrent} />
          <button
            type="button"
            onClick={() => setCurrent({ ...current, text: `${current.text}!` })}
          >
            edit
          </button>
          <output data-testid="text">{current.text}</output>
        </>
      );
    }
    render(<Harness />);
    const input = screen.getByRole("textbox", { name: "New link" });
    await userEvent.type(input, "https://new.com");
    await userEvent.click(screen.getByRole("button", { name: "Replace link" }));
    await userEvent.clear(input);
    await userEvent.type(input, "nope");
    await userEvent.click(screen.getByRole("button", { name: "Replace link" }));
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "edit" }));
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    expect(screen.getByTestId("text")).toHaveTextContent("https://new.com");
  });

  it("keeps the replace button disabled until a link is typed", () => {
    render(<PromoLinkReplace post={post} onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Replace link" })).toBeDisabled();
  });
});
