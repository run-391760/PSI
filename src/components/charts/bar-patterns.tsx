/** SVG hatching shared by CX report bar charts; each chart supplies a unique prefix. */
export function BarPatterns({ id, colors }: { id: string; colors: string[] }) {
  return (
    <defs>
      {colors.map((color, i) => (
        <pattern key={i} id={`${id}-${i}`} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
          <rect width="6" height="6" fill={color} fillOpacity="0.09" />
          <path d="M0 0V6" stroke={color} strokeWidth="1.4" strokeOpacity="0.8" />
        </pattern>
      ))}
    </defs>
  );
}
