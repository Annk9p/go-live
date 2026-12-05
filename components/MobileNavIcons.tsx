import type { SVGProps } from "react";
type IconProps = SVGProps<SVGSVGElement> & { size?: number };
const Icon = ({ size = 24, children, ...props }: IconProps) =>
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden {...props}>{children}</svg>;
export const HomeOutline = (p: IconProps) => <Icon {...p}><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M9 21v-7h6v7"/></Icon>;
export const CalendarDaysOutline = (p: IconProps) => <Icon {...p}><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18M8 14h2M14 14h2M8 18h2"/></Icon>;
export const ChartOutline = (p: IconProps) => <Icon {...p}><path d="M4 20V4M4 20h17M8 17v-5M13 17V7M18 17v-8"/></Icon>;
export const MegaphoneOutline = (p: IconProps) => <Icon {...p}><path d="M3 10v4a2 2 0 0 0 2 2h3l2 5h3l-2-5h1l8 4V4l-8 4H5a2 2 0 0 0-2 2zM12 8v8M20 9a3 3 0 0 1 0 6"/></Icon>;
export const UserRoundOutline = (p: IconProps) => <Icon {...p}><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></Icon>;
