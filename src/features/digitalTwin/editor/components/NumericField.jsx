import { useContext, useEffect, useRef, useState } from "react";
import { NumericFieldPrecisionContext, numericFieldPolicy } from "./numericFieldPrecision.js";

import styles from "./NumericField.module.css";

function formatValue(value, precision = 4) {
  const numericValue = Number(value);
  return Number.isFinite(numericValue)
    ? String(Number(numericValue.toFixed(precision)))
    : "";
}

export default function NumericField({
  label,
  value,
  unit,
  step = 0.1,
  min,
  displayPrecision = 4,
  disabled = false,
  onChange,
}) {
  const maxPrecision = useContext(NumericFieldPrecisionContext);
  const policy = numericFieldPolicy({ displayPrecision, step, min, maxPrecision });
  const { precision } = policy;
  const [draftValue, setDraftValue] = useState(() => formatValue(value, precision));
  const isEditingRef = useRef(false);
  const editedRef = useRef(false);
  const externalValueRef = useRef(value);

  useEffect(() => {
    externalValueRef.current = value;
    if (!isEditingRef.current || disabled) {
      setDraftValue(formatValue(value, precision));
    }
  }, [disabled, value, precision]);

  function handleChange(event) {
    const nextDraft = event.target.value;
    editedRef.current = true;
    setDraftValue(nextDraft);

    if (nextDraft.trim() === "") {
      return;
    }

    const nextValue = Number(nextDraft);

    if (Number.isFinite(nextValue)) {
      const rounded = policy.round(nextValue);
      if (rounded !== nextValue) setDraftValue(formatValue(rounded, precision));
      onChange(rounded);
    }
  }

  function handleBlur() {
    isEditingRef.current = false;
    if (!editedRef.current) {
      setDraftValue(formatValue(externalValueRef.current, precision));
      return;
    }
    const parsedValue = Number(draftValue);

    if (draftValue.trim() === "" || !Number.isFinite(parsedValue)) {
      setDraftValue(formatValue(value, precision));
      return;
    }

    const committedValue = policy.round(policy.min === undefined
      ? parsedValue
      : Math.max(policy.min, parsedValue));
    setDraftValue(formatValue(committedValue, precision));

    if (committedValue !== Number(value)) {
      onChange(committedValue);
    }
    window.requestAnimationFrame(() => {
      if (!isEditingRef.current) setDraftValue(formatValue(externalValueRef.current, precision));
    });
  }

  return (
    <label className={styles.field}>
      <span className={styles.label}>{label}</span>
      <span className={styles.inputShell}>
        <input
          type="number"
          value={draftValue}
          min={policy.min}
          step={policy.step}
          disabled={disabled}
          inputMode="decimal"
          title={Number.isFinite(Number(value)) ? `${maxPrecision === null ? Number(value) : formatValue(value, precision)}${unit ? ` ${unit}` : ""}` : undefined}
          onFocus={() => {
            isEditingRef.current = true;
            editedRef.current = false;
            setDraftValue(formatValue(value, precision));
          }}
          onChange={handleChange}
          onBlur={handleBlur}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        {unit && <span className={styles.unit}>{unit}</span>}
      </span>
    </label>
  );
}
