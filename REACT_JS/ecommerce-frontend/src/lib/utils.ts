import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

// cn() merges Tailwind classes safely — no duplicate or conflicting classes
// Example: cn('px-4 px-6') → 'px-6'  (last wins)
// Example: cn('text-red-500', isActive && 'text-blue-500') → conditional classes
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
