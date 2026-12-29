import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "defaultValue" | "onChange"> & {
  type?: "date" | "time";
  value: string;
  onChange: (value: string) => void;
};

/** A date or time field that can be typed into part by part. React writes a
 * controlled value back to the page after each change, and WebKit then drops
 * the rest of what is typed. So this writes only a value that differs. */
export function DateInput({ type = "date", value, onChange, ...rest }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const [initial] = useState(value);
  useLayoutEffect(() => {
    if (ref.current && ref.current.value !== value) ref.current.value = value;
  });
  return <input {...rest} ref={ref} type={type} defaultValue={initial} onChange={(event) => onChange(event.target.value)} />;
}
