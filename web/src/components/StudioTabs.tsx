import Link from "next/link";

type StudioTabsProps = {
  active: "mockup" | "remove-background";
};

export default function StudioTabs({ active }: StudioTabsProps) {
  return (
    <nav className="studio-tabs" aria-label="Studio tools">
      <Link
        href="/"
        className={`studio-tab ${active === "mockup" ? "is-active" : ""}`}
        aria-current={active === "mockup" ? "page" : undefined}
      >
        Mockup studio
      </Link>
      <Link
        href="/remove-background"
        className={`studio-tab ${active === "remove-background" ? "is-active" : ""}`}
        aria-current={active === "remove-background" ? "page" : undefined}
      >
        Remove background
      </Link>
    </nav>
  );
}
