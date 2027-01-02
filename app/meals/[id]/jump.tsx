"use client";

// Jumps to a part of the recipe, unfolding it first. The link itself works without this for the parts already open.
export function JumpLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <a
      href={`#${to}`}
      onClick={(e) => {
        const target = document.getElementById(to);
        if (!target) return;
        e.preventDefault();
        if (target instanceof HTMLDetailsElement) target.open = true;
        target.scrollIntoView({ block: "start" });
      }}
    >
      {children}
    </a>
  );
}
