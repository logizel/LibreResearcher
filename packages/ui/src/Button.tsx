import type { ButtonHTMLAttributes } from 'react'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'danger' | 'ghost' | 'outline'
  size?: 'sm' | 'md' | 'lg'
}

/** A button that never submits a form by accident. Tailwind-styled. */
export function Button({
  variant = 'default',
  size = 'md',
  className,
  type = 'button',
  disabled,
  ...rest
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-offset-2'
  const variants: Record<string, string> = {
    default: 'bg-surface border border-border text-text hover:bg-hover hover:border-border-focus',
    primary:
      'bg-primary border-primary text-primary-text hover:bg-primary-focus focus:ring-primary',
    danger: 'bg-danger border-danger text-white hover:bg-danger-focus focus:ring-danger',
    ghost: 'bg-transparent border-transparent text-text hover:bg-hover focus:ring-transparent',
    outline: 'bg-transparent border-border text-text hover:bg-hover focus:ring-transparent',
  }
  const sizes: Record<string, string> = {
    sm: 'px-3 py-1.5 text-sm',
    md: 'px-4 py-2 text-sm',
    lg: 'px-6 py-3 text-base',
  }
  return (
    <button
      type={type}
      disabled={disabled}
      className={`${base} ${variants[variant]} ${sizes[size]} ${className ?? ''}`}
      {...rest}
    />
  )
}
