"use client";
import { useEffect, useId, useRef, useState } from "react";
import { kinds, type ConversionKind } from "@/lib/projects";
import FormatIcon from "../FormatIcon";

export type ConversionOption = { value: string; label: string; kind: ConversionKind };
export const defaultConversionOptions: ConversionOption[] = (["rvt-glb", "rvt-ifc", "dwg-glb"] satisfies ConversionKind[]).map((kind) => ({ value: kind, label: kinds[kind], kind }));

export default function ConversionSelect({ label, value, options, onChange, disabled = false, className = "" }: {
  label: string;
  value: string;
  options: ConversionOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target instanceof Node ? event.target : null)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const show = () => {
    setActive(Math.max(0, options.findIndex((option) => option.value === value)));
    setOpen(true);
  };
  const choose = (option: ConversionOption) => {
    onChange(option.value);
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    <div ref={root} className={`conversion-select ${className}`} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <button ref={trigger} type="button" role="combobox" className="conversion-select-trigger" aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-activedescendant={open ? `${listId}-${active}` : undefined} disabled={disabled} onClick={() => open ? setOpen(false) : show()} onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); show(); }
        if (!open) return;
        if (event.key === "Escape") { event.preventDefault(); setOpen(false); }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setActive((index) => (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
        }
        if (event.key === "Home" || event.key === "End") { event.preventDefault(); setActive(event.key === "Home" ? 0 : options.length - 1); }
        if ((event.key === "Enter" || event.key === " ") && options[active]) { event.preventDefault(); choose(options[active]); }
      }}>
        {selected && <FormatIcon format={selected.kind === "rvt-ifc" ? "ifc" : "glb"} />}
        <span>{selected?.label}</span><span className="conversion-select-arrow" aria-hidden>▾</span>
      </button>
      {open && <div id={listId} role="listbox" aria-label={label} className="conversion-select-menu" onMouseDown={(event) => event.preventDefault()}>
        {options.map((option, index) => <div id={`${listId}-${index}`} key={option.value} role="option" aria-selected={option.value === value} className="conversion-select-option" data-active={index === active || undefined} onMouseEnter={() => setActive(index)} onClick={() => choose(option)}>
          <FormatIcon format={option.kind === "rvt-ifc" ? "ifc" : "glb"} /><span>{option.label}</span>
        </div>)}
      </div>}
    </div>
  );
}
