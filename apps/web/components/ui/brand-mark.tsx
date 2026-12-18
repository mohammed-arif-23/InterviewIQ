export function BrandMark({
  size = 22,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <img
      src="/classroom/mark.svg"
      width={size}
      height={size}
      alt=""
      className={className}
    />
  );
}
