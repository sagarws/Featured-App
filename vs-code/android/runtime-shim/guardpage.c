/*
 * MobileCode runtime shim (LD_PRELOAD, musl/aarch64).
 * Android denies making a thread's own stack executable (SELinux execstack). Threads created with a
 * zero guard size (OpenJDK does this) let the kernel merge a later anonymous page into the stack
 * mapping, so the JVM's mprotect(RWX) of that page is refused and the VM cannot start.
 * Keeping one guard page below every stack prevents the merge. Nothing else is changed.
 */
typedef unsigned long size_t;
typedef struct { unsigned long __s[8]; } pthread_attr_t;
extern void *dlsym(void *, const char *);
#define RTLD_NEXT ((void *)-1)
int pthread_attr_setguardsize(pthread_attr_t *a, size_t g) {
  static int (*real)(pthread_attr_t *, size_t);
  if (!real) real = (int (*)(pthread_attr_t *, size_t))dlsym(RTLD_NEXT, "pthread_attr_setguardsize");
  return real(a, g < 4096 ? 4096 : g);
}
