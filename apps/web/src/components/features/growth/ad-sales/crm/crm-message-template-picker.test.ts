import { describe, expect, it } from "vitest";
import { crmTemplateToken } from "./crm-message-template-picker";

describe("CRM saved message shortcuts", () => {
  it.each([["/", ""], ["/внеш", "внеш"], ["Текст /внут", "внут"], ["#добивка", "добивка"]])(
    "recognizes %s at the end of a draft",
    (draft, token) => expect(crmTemplateToken(draft)).toBe(token),
  );

  it.each(["https://t.me/channel", "слово/часть", "/внеш потом"])(
    "preserves ordinary text in %s",
    (draft) => expect(crmTemplateToken(draft)).toBeUndefined(),
  );
});
