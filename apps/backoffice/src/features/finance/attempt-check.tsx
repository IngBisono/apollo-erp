import { useMutation } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useRef } from "react";
import { Button } from "../../components/Button";
import { ApiRequestError } from "../../lib/server-errors";

/** Whether an attempt without an answer was registered: the id of the attempt is also the id of its record. */
export function useAttemptCheck<TRecord>({
  read,
  onFound,
  copy,
}: {
  read: (id: string) => Promise<TRecord>;
  onFound: (record: TRecord) => void;
  copy: { hint: string; action: string; pending: string; missing: string };
}) {
  const attemptRef = useRef("");
  const check = useMutation({ mutationFn: (id: string) => read(id) });
  const result =
    check.error instanceof ApiRequestError && check.error.status === 404
      ? copy.missing
      : check.error?.message;
  return {
    begin(operationId: string) {
      attemptRef.current = operationId;
      check.reset();
    },
    feedback: ({ uncertain, pending }: { uncertain: boolean; pending: boolean }) =>
      uncertain && (
        <div className="status lab-notice">
          <p>{copy.hint}</p>
          <div className="actions">
            <Button
              pending={check.isPending}
              pendingLabel={copy.pending}
              disabled={pending}
              onClick={() => check.mutate(attemptRef.current, { onSuccess: onFound })}
            >
              <Search aria-hidden="true" />
              {copy.action}
            </Button>
          </div>
          {result && <p role="status">{result}</p>}
        </div>
      ),
  };
}
