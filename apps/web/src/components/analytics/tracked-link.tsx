import Link from "next/link";

// Retain the existing marketing call sites without forwarding tracking metadata to the DOM.
export function TrackedLink({ eventName: _name, eventProps: _props, ...props }: React.ComponentProps<typeof Link> & {
  eventName?: string; eventProps?: Record<string, string>;
}) {
  return <Link {...props} />;
}

export function TrackedAnchor({ eventName: _name, eventProps: _props, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
  eventName?: string; eventProps?: Record<string, string>;
}) {
  return <a {...props} />;
}
