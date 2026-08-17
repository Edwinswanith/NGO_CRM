import { useEffect, useState } from "react";
import { Button, Drawer } from "./ui.jsx";

function isRequired(field, values) {
  return typeof field.required === "function"
    ? field.required(values)
    : Boolean(field.required);
}

export function RecordForm({
  open,
  title,
  description,
  fields,
  initialValues = {},
  onClose,
  onSubmit,
  submitLabel = "Save record",
  submitVariant = "primary",
  busy,
}) {
  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState({});
  useEffect(() => {
    if (open) {
      setValues(initialValues);
      setErrors({});
    }
    // Reset only when the drawer opens. Depending on object identity here would
    // erase fields on every keystroke when a caller uses the default values.
  }, [open]);

  const submit = async (event) => {
    event.preventDefault();
    const nextErrors = {};
    for (const field of fields) {
      if (
        isRequired(field, values) &&
        (field.type === "checkbox"
          ? values[field.key] !== true
          : !String(values[field.key] ?? "").trim())
      )
        nextErrors[field.key] = `${field.label} is required`;
      const numericValue = Number(values[field.key]);
      if (
        field.type === "number" &&
        String(values[field.key] ?? "") !== "" &&
        Number.isFinite(numericValue)
      ) {
        if (field.min != null && numericValue < field.min)
          nextErrors[field.key] =
            `${field.label} must be at least ${field.min}`;
        if (field.max != null && numericValue > field.max)
          nextErrors[field.key] =
            `${field.label} must be no more than ${field.max}`;
      }
      const customError = field.validate?.(values[field.key], values);
      if (customError) nextErrors[field.key] = customError;
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    const payload = Object.fromEntries(
      fields.map((field) => {
        let value = values[field.key];
        if (field.type === "number")
          value = String(value ?? "").trim() === "" ? "" : Number(value);
        if (field.type === "checkbox") value = Boolean(value);
        return [field.key, value];
      }),
    );
    await onSubmit(payload);
  };

  return (
    <Drawer
      open={open}
      title={title}
      description={description}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="record-form"
            variant={submitVariant}
            disabled={busy}
          >
            {busy ? "Saving…" : submitLabel}
          </Button>
        </>
      }
    >
      <form id="record-form" className="record-form" onSubmit={submit}>
        {fields.map((field) => (
          <label
            key={field.key}
            className={`${field.full ? "field field--full" : "field"}${field.type === "checkbox" ? " field--checkbox" : ""}`}
          >
            <span>
              {field.label}
              {isRequired(field, values) && <i aria-hidden="true">*</i>}
            </span>
            {field.type === "select" || field.type === "multiselect" ? (
              <select
                multiple={field.type === "multiselect"}
                value={
                  field.type === "multiselect"
                    ? values[field.key] || []
                    : (values[field.key] ?? "")
                }
                aria-invalid={Boolean(errors[field.key])}
                aria-describedby={
                  errors[field.key]
                    ? `field-${field.key}-error`
                    : field.help
                      ? `field-${field.key}-help`
                      : undefined
                }
                onChange={(event) => {
                  const value =
                    field.type === "multiselect"
                      ? [...event.target.selectedOptions].map(
                          (option) => option.value,
                        )
                      : event.target.value;
                  setValues((current) => ({
                    ...current,
                    [field.key]: value,
                  }));
                }}
              >
                {field.type !== "multiselect" && (
                  <option value="">Select</option>
                )}
                {field.options.map((option) => (
                  <option
                    key={typeof option === "string" ? option : option.value}
                    value={typeof option === "string" ? option : option.value}
                  >
                    {typeof option === "string" ? option : option.label}
                  </option>
                ))}
              </select>
            ) : field.type === "textarea" ? (
              <textarea
                rows={5}
                maxLength={field.maxLength}
                value={values[field.key] ?? ""}
                aria-invalid={Boolean(errors[field.key])}
                aria-describedby={
                  errors[field.key]
                    ? `field-${field.key}-error`
                    : field.help
                      ? `field-${field.key}-help`
                      : undefined
                }
                onChange={(event) =>
                  setValues((current) => ({
                    ...current,
                    [field.key]: event.target.value,
                  }))
                }
              />
            ) : field.type === "checkbox" ? (
              <input
                type="checkbox"
                checked={Boolean(values[field.key])}
                aria-invalid={Boolean(errors[field.key])}
                aria-describedby={
                  errors[field.key]
                    ? `field-${field.key}-error`
                    : field.help
                      ? `field-${field.key}-help`
                      : undefined
                }
                onChange={(event) =>
                  setValues((current) => ({
                    ...current,
                    [field.key]: event.target.checked,
                  }))
                }
              />
            ) : (
              <input
                type={field.type || "text"}
                value={values[field.key] ?? ""}
                min={field.min}
                max={field.max}
                maxLength={field.maxLength}
                aria-invalid={Boolean(errors[field.key])}
                aria-describedby={
                  errors[field.key]
                    ? `field-${field.key}-error`
                    : field.help
                      ? `field-${field.key}-help`
                      : undefined
                }
                onChange={(event) =>
                  setValues((current) => ({
                    ...current,
                    [field.key]: event.target.value,
                  }))
                }
              />
            )}
            {field.help && (
              <small id={`field-${field.key}-help`}>{field.help}</small>
            )}
            {errors[field.key] && (
              <em id={`field-${field.key}-error`} role="alert">
                {errors[field.key]}
              </em>
            )}
          </label>
        ))}
      </form>
    </Drawer>
  );
}
