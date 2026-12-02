import type { ButtonHTMLAttributes } from 'react'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'danger'
}

/** A button that never submits a form by accident. */
export function Button({ variant = 'default', className, type = 'button', ...rest }: ButtonProps) {
  const classes = ['lr-button', variant !== 'default' && `lr-button--${variant}`, className]
  return <button type={type} className={classes.filter(Boolean).join(' ')} {...rest} />
}
