import { useState } from "react";
import { fireEvent, screen } from "@testing-library/react";
import { renderInRussian as render } from "@/test/render-with-i18n";
import { describe, expect, it, vi } from "vitest";
import { AiPostingTaxonomyEditor } from "./ai-posting-taxonomy-editor";
import type {
  AiPostingLength,
  AiPostingRubric,
} from "./ai-posting-content-model";

vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: () => <button type="button">picker</button>,
}));

const short: AiPostingLength = {
  id: "len-short",
  name: "Короткий",
  emoji: "⚡",
  minCharacters: 100,
  maxCharacters: 300,
};
const long: AiPostingLength = {
  id: "len-long",
  name: "Длинный",
  emoji: "📚",
  minCharacters: 800,
  maxCharacters: null,
};
const rubric: AiPostingRubric = {
  id: "rub-1",
  sphereId: null,
  name: "Новости",
  emoji: "📰",
  description: "",
  goal: "",
  lengthIds: ["len-short", "len-long"],
};

function Harness() {
  const [lengths, setLengths] = useState<AiPostingLength[]>([short, long]);
  const [rubrics, setRubrics] = useState<AiPostingRubric[]>([rubric]);
  return (
    <>
      <AiPostingTaxonomyEditor
        spheres={[]}
        rubrics={rubrics}
        lengths={lengths}
        mediaPreferences={[]}
        onSpheres={() => undefined}
        onRubrics={setRubrics}
        onLengths={setLengths}
      />
      <output data-testid="rubric-length-ids">
        {rubrics[0]?.lengthIds.join(",")}
      </output>
    </>
  );
}

const queryField = (label: string) =>
  screen.queryByText(label)?.parentElement?.querySelector("input") ?? null;
const field = (label: string) => queryField(label) as HTMLInputElement;
const openLengths = () =>
  fireEvent.click(screen.getByRole("tab", { name: "Длины" }));

describe("AiPostingTaxonomyEditor lengths", () => {
  it("creates, edits, cancels and deletes a length used by a rubric", () => {
    render(<Harness />);
    openLengths();

    fireEvent.click(screen.getByRole("button", { name: /Добавить длину/ }));
    const save = screen.getByRole("button", { name: "Сохранить" });
    expect(save).toBeDisabled();
    fireEvent.change(field("Название"), {
      target: { value: "  Средний " },
    });
    fireEvent.change(field("От символов"), {
      target: { value: "400" },
    });
    fireEvent.change(field("До (пусто = ∞)"), {
      target: { value: "100" },
    });
    fireEvent.click(save); // max < min: rejected, draft stays
    expect(field("Название")).toBeTruthy();
    fireEvent.change(field("До (пусто = ∞)"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(screen.getByText("Средний")).toBeInTheDocument();
    expect(screen.getByText("400–∞ символов")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Редактировать длину Короткий" }),
    );
    expect(field("Название")).toHaveValue("Короткий");
    fireEvent.change(field("До (пусто = ∞)"), {
      target: { value: "350" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(screen.getByText("100–350 символов")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Добавить длину" }));
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(queryField("Название")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Удалить длину Короткий" }),
    );
    expect(screen.queryByText("Короткий")).not.toBeInTheDocument();
    expect(screen.getByTestId("rubric-length-ids")).toHaveTextContent(
      "len-long",
    );
    expect(screen.getByTestId("rubric-length-ids")).not.toHaveTextContent(
      "len-short",
    );
  });

  it("closes the draft when the edited length is deleted", () => {
    render(<Harness />);
    openLengths();
    fireEvent.click(
      screen.getByRole("button", { name: "Редактировать длину Длинный" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Удалить длину Длинный" }),
    );
    expect(queryField("Название")).toBeNull();
  });
});
