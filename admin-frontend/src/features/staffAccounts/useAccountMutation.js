import { useEffect, useRef, useState } from "react";
import { useSession } from "../session/hooks/useSession.js";
import { accountError, validateDetail } from "./accountContract.js";

export function useAccountMutation() {
  const { model } = useSession();
  const controller = useRef(null);
  const [state, setState] = useState({ busy: false, error: "", review: false });
  useEffect(() => () => controller.current?.abort(), []);
  async function submit(path, method, body, done) {
    if (controller.current || state.review) return;
    const current = new AbortController();
    controller.current = current;
    setState({ busy: true, error: "", review: false });
    try {
      const response = validateDetail(
        await model.request(path, { method, body, signal: current.signal }),
      );
      if (current.signal.aborted) throw Error();
      setState({ busy: false, error: "", review: false });
      done(response);
    } catch (error) {
      setState({
        busy: false,
        error: accountError(error),
        review: error.status !== 400 && error.status !== 403,
      });
    } finally {
      controller.current = null;
    }
  }
  return {
    ...state,
    submit,
    clear: () => setState({ busy: false, error: "", review: false }),
  };
}
