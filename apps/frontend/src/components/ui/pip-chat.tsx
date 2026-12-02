import Image from 'next/image';
import type { ComponentProps } from 'react';

export function PipAvatar() {
 return <Image className="pip-avatar" src="/brand/pip-avatar.svg" alt="" width={36} height={36} />;
}

export function PipLauncher({ children = 'Chat with Pip', className, ...props }: ComponentProps<'button'>) {
 return <button type="button" {...props} className={className ? `pip-launcher ${className}` : 'pip-launcher'}>
  <Image src="/brand/pip-the-sprout.svg" alt="" width={32} height={32} />
  {children}
 </button>;
}
