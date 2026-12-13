import { useLayoutEffect, useRef } from "react";

export default function PasswordFields({ prefix, readyRef }) {
  const first = useRef(null),
    second = useRef(null);
  useLayoutEffect(() => {
    const clear = () => {
      if (first.current) first.current.value = "";
      if (second.current) second.current.value = "";
    };
    readyRef.current = () => {
      const password = first.current?.value ?? "";
      const confirmation = second.current?.value ?? "";
      clear();
      return { password, confirmation };
    };
    // Activity also runs this cleanup when a session check hides the workspace.
    return () => {
      clear();
      readyRef.current = null;
    };
  }, [readyRef]);
  return (
    <>
      <label htmlFor={prefix + "-password"}>New password</label>
      <input
        id={prefix + "-password"}
        ref={first}
        type="password"
        autoComplete="new-password"
        required
        aria-describedby={prefix + "-hint"}
      />
      <p id={prefix + "-hint"} className="hint">
        Use 15–128 characters. Spaces are preserved.
      </p>
      <label htmlFor={prefix + "-confirm"}>Confirm password</label>
      <input
        id={prefix + "-confirm"}
        ref={second}
        type="password"
        autoComplete="new-password"
        required
      />
    </>
  );
}
