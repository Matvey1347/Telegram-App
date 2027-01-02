"use client";

import { Children, isValidElement, useId, useState, type ComponentProps, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { uiCopy } from "@/lib/ui-i18n";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { ResolvedEmoji } from "@telegram-system/shared";
import type { SelectProps } from "../select";
import { OptionIcon } from "../select-shared";
import { FramedControl, describedBy, framedName, useFieldScope, useFrameLabel } from "../field-frame";
import { Modal } from "./modal";

type Option = ComponentProps<"option"> & Partial<Record<`data-${string}`, string>>;

export function Select({ ref, trigger, ...props }: SelectProps & {
  ref?: React.Ref<HTMLButtonElement>;
  /** What the button shows instead of the chosen option, for a button that names an action. */
  trigger?: React.ReactNode;
}) {
  const locale = useOptionalI18n()?.locale, ui = uiCopy(props.uiLocale ?? locale);
  const options = Children.toArray(props.children).filter(isValidElement<Option>).map(({ props: p }, index) => {
    const label = Children.toArray(p.children).join("");
    const meta = p["data-option-meta"];
    // A shorter text for the closed field; the list keeps the full one.
    const short = p["data-selected-label"];
    // `data-icon` is the saved icon itself: an emoji, a custom emoji or a picture. It never reaches the DOM.
    const saved = p["data-icon"] as unknown as ResolvedEmoji | null | undefined;
    const icon = saved ? <IconAvatar icon={saved} size="xs" plain bordered={false} decorative /> :
      <OptionIcon iconEmoji={p["data-icon-emoji"]} iconUrl={p["data-icon-url"]} fallback={p["data-icon-fallback"]} />;
    // A badge after the text, such as a colored type; like the icon, it never reaches the DOM.
    const badge = p["data-badge"] as React.ReactNode;
    return { index, label, short, meta, icon, badge, value: String(p.value ?? label), disabled: p.disabled, hidden: p.hidden };
  });
  const [value, setValue] = useState(String(props.defaultValue ?? options[0]?.value ?? ""));
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const [edge, setEdge] = useState<"ArrowUp" | "ArrowDown">();
  const [deferSearchFocus, setDeferSearchFocus] = useState(false);
  const [query, setQuery] = useState("");
  const frameLabel = useFrameLabel(trigger ? false : props.frameLabel, props["aria-label"]);
  const field = useFieldScope();
  const id = useId(), name = props["aria-label"] ?? frameLabel ?? field.name ?? ui.select;
  const current = String(props.value ?? value), selected = options.find(o => o.value === current);
  const visible = options.filter(o => !o.hidden);
  const search = visible.length > 5 || props.onSearchPaste;
  const matches = visible.filter(o => [o.label, o.meta, o.value].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const focus = edge === "ArrowUp" ? matches.findLast(o => !o.disabled) : matches.find(o => !o.disabled);
  const focusSearch = search && !deferSearchFocus && (!edge || !focus);
  const focusOption = deferSearchFocus && selected && !selected.disabled && matches.includes(selected) ? selected : focus;
  const close = () => { setAnchor(undefined); setQuery(""); setEdge(undefined); };
  const pick = (next: string) => {
    setValue(next);
    props.onChange?.({ target: { name: props.name, value: next } } as React.ChangeEvent<HTMLSelectElement>);
    close();
  };
  const navigate = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]:enabled'));
    const index = buttons.indexOf(e.target as HTMLButtonElement);
    if (index < 0 && e.key === "Enter") { e.preventDefault(); buttons[0]?.click(); return; }
    if (index < 0 && !e.key.startsWith("Arrow")) return;
    const next = { ArrowDown: Math.min(index + 1, buttons.length - 1), ArrowUp: index < 0 ? buttons.length - 1 : Math.max(0, index - 1),
      Home: 0, End: buttons.length - 1 }[e.key];
    if (next !== undefined) { e.preventDefault(); buttons[next]?.focus(); }
  };
  const open = (button: HTMLButtonElement, pointer = false) => {
    setDeferSearchFocus(pointer && window.innerWidth < 768);
    button.focus({ preventScroll: true });
    props.onFocus?.({ target: { name: props.name, value: current } } as React.FocusEvent<HTMLSelectElement>);
    setAnchor(button);
  };
  return <>
    <FramedControl label={frameLabel} className={props.className}>{className => <button ref={ref} id={props.id} type="button" aria-label={framedName(props["aria-label"], frameLabel ?? (trigger ? undefined : field.name), selected?.short || selected?.label || current || ui.select)} aria-labelledby={props["aria-labelledby"]}
      aria-describedby={describedBy(props["aria-describedby"], field.errorId)} disabled={props.disabled} aria-haspopup="dialog" aria-expanded={!!anchor}
      aria-controls={anchor ? id : undefined} className={`nx-field nx-select ${className}`}
      onClick={e => open(e.currentTarget, e.detail > 0)} onKeyDown={e => {
        props.onKeyDown?.(e as unknown as KeyboardEvent<HTMLSelectElement>);
        if (!e.defaultPrevented && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          e.preventDefault(); setEdge(e.key); open(e.currentTarget);
        }
      }}>
      {trigger ?? <>{selected?.icon}<span className="truncate" title={selected?.short && selected.label}>{selected?.short || selected?.label || current || ui.select}</span>{selected?.badge}<ChevronDown size={18} /></>}
    </button>}</FramedControl>
    {props.name && <input type="hidden" name={props.name} value={current} disabled={props.disabled} />}
    {anchor && createPortal(<Modal open title={name} onClose={close} anchor={anchor}>
      <div className="nx-select-menu" onKeyDown={navigate}>
        {search && <input data-initial-focus={focusSearch ? true : undefined} className="nx-field" aria-label={props.searchPlaceholder ?? ui.search}
          placeholder={props.searchPlaceholder ?? ui.search} value={query} onChange={e => setQuery(e.target.value)}
          onPaste={async e => { if (await props.onSearchPaste?.(e.clipboardData.getData("text").trim())) close(); }} />}
        <div role="listbox" aria-label={name} id={id}>
          {matches.map(o => <button type="button" className="nx-option" key={`${o.value}-${o.index}`} role="option"
            data-initial-focus={!focusSearch && o === focusOption ? true : undefined} aria-selected={o === selected}
            disabled={o.disabled} onClick={() => pick(o.value)}>
            {o.icon}<span>{o.label}{o.meta && <small>{o.meta}</small>}</span>{o.badge}{o === selected && <Check size={18} />}
          </button>)}
          {!matches.length && <p role="status">{ui.noOptions}</p>}
        </div>
      </div>
    </Modal>, document.body)}
  </>;
}
