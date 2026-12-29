import { useEffect, useId, useRef, type FormEvent, type ReactNode } from "react";

interface PanelProps {
  title: string;
  /** Called when the panel is dismissed: Cancel, Escape, or a tap outside it. */
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
  children: ReactNode;
}

/**
 * The frame of every panel that asks for something: a form in a modal dialog with
 * its title and Cancel. It opens from the top of the screen, not the bottom, so
 * the phone keyboard never covers it (decision 25).
 *
 * Opening focuses Cancel, the first control. A panel that wants the cursor
 * elsewhere moves it in its own effect, which runs after this one.
 */
export function Panel({ title, onClose, onSubmit, children }: PanelProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="panel"
      aria-labelledby={titleId}
      onClose={onClose}
      // A tap on the dimmed area outside the panel closes it.
      onClick={(event) => {
        if (event.target === dialogRef.current) dialogRef.current?.close();
      }}
    >
      <form className="panel-body" onSubmit={onSubmit} noValidate>
        <div className="panel-head">
          <h2 id={titleId} className="panel-title">
            {title}
          </h2>
          <button type="button" className="link-button" onClick={() => dialogRef.current?.close()}>
            Cancel
          </button>
        </div>
        {children}
      </form>
    </dialog>
  );
}
