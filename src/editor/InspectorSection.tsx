/**
 * The right rail's section header. Extracted so sections that live in their
 * own files (Captions) look identical to the ones declared inline in
 * `Inspector`.
 */
export function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="text-xs uppercase tracking-wider text-muted-foreground mb-2">
        {title}
      </div>
      {children}
    </div>
  );
}
