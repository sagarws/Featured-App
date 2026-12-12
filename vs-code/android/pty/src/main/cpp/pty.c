/*
 * Pseudo-terminal for local shells.
 *
 * open(): creates a PTY pair, forks, makes the child a session leader with the
 * slave as its controlling terminal and execs `path` with the given argv/envp
 * in `cwd`. Everything the child needs is prepared before fork(): between
 * fork() and execve() only async-signal-safe calls are made.
 */
#include <jni.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <termios.h>
#include <unistd.h>

static void throw_io(JNIEnv *env, const char *what) {
  char msg[256];
  snprintf(msg, sizeof msg, "%s: %s", what, strerror(errno));
  jclass c = (*env)->FindClass(env, "java/io/IOException");
  if (c) (*env)->ThrowNew(env, c, msg);
}

/* Java String[] -> NULL-terminated char** (malloc'd copies). */
static char **to_cstrings(JNIEnv *env, jobjectArray arr) {
  jsize n = arr ? (*env)->GetArrayLength(env, arr) : 0;
  char **out = calloc((size_t)n + 1, sizeof(char *));
  if (!out) return NULL;
  for (jsize i = 0; i < n; i++) {
    jstring s = (jstring)(*env)->GetObjectArrayElement(env, arr, i);
    const char *u = (*env)->GetStringUTFChars(env, s, NULL);
    out[i] = strdup(u ? u : "");
    if (u) (*env)->ReleaseStringUTFChars(env, s, u);
    (*env)->DeleteLocalRef(env, s);
  }
  return out;
}

static void free_cstrings(char **a) {
  if (!a) return;
  for (char **p = a; *p; p++) free(*p);
  free(a);
}

JNIEXPORT jintArray JNICALL Java_com_mobilecode_pty_Pty_open(JNIEnv *env, jclass cls, jstring jpath,
                                                             jobjectArray jargv, jobjectArray jenvp,
                                                             jstring jcwd, jint rows, jint cols) {
  (void)cls;
  int ptm = posix_openpt(O_RDWR | O_NOCTTY | O_CLOEXEC);
  if (ptm < 0) { throw_io(env, "posix_openpt"); return NULL; }
  char devname[64];
  if (grantpt(ptm) != 0 || unlockpt(ptm) != 0 || ptsname_r(ptm, devname, sizeof devname) != 0) {
    throw_io(env, "pty setup");
    close(ptm);
    return NULL;
  }
  struct termios tios;
  if (tcgetattr(ptm, &tios) == 0) {
    tios.c_iflag |= IUTF8;
    tios.c_iflag &= ~(IXON | IXOFF);
    tcsetattr(ptm, TCSANOW, &tios);
  }
  struct winsize ws = {.ws_row = (unsigned short)rows, .ws_col = (unsigned short)cols};
  ioctl(ptm, TIOCSWINSZ, &ws);

  const char *p = (*env)->GetStringUTFChars(env, jpath, NULL);
  const char *c = (*env)->GetStringUTFChars(env, jcwd, NULL);
  char *path = strdup(p);
  char *cwd = strdup(c);
  (*env)->ReleaseStringUTFChars(env, jpath, p);
  (*env)->ReleaseStringUTFChars(env, jcwd, c);
  char **argv = to_cstrings(env, jargv);
  char **envp = to_cstrings(env, jenvp);
  struct rlimit rl;
  int maxfd = (getrlimit(RLIMIT_NOFILE, &rl) == 0 && rl.rlim_cur < 65536) ? (int)rl.rlim_cur : 4096;

  pid_t pid = fork();
  if (pid < 0) {
    throw_io(env, "fork");
    close(ptm);
    free(path); free(cwd); free_cstrings(argv); free_cstrings(envp);
    return NULL;
  }
  if (pid == 0) {
    /* Child. */
    sigset_t none;
    sigemptyset(&none);
    sigprocmask(SIG_SETMASK, &none, NULL);
    for (int s = 1; s < NSIG; s++) signal(s, SIG_DFL);
    close(ptm);
    setsid();
    int pts = open(devname, O_RDWR);
    if (pts < 0) _exit(126);
    ioctl(pts, TIOCSCTTY, 0);
    dup2(pts, 0);
    dup2(pts, 1);
    dup2(pts, 2);
    for (int fd = 3; fd < maxfd; fd++) close(fd);
    if (chdir(cwd) != 0) {
      static const char m[] = "warning: cannot enter the project folder\r\n";
      write(2, m, sizeof m - 1);
    }
    execve(path, argv, envp);
    static const char m[] = "cannot start the shell\r\n";
    write(2, m, sizeof m - 1);
    _exit(127);
  }
  free(path); free(cwd); free_cstrings(argv); free_cstrings(envp);

  jintArray result = (*env)->NewIntArray(env, 2);
  jint vals[2] = {pid, ptm};
  (*env)->SetIntArrayRegion(env, result, 0, 2, vals);
  return result;
}

JNIEXPORT void JNICALL Java_com_mobilecode_pty_Pty_resize(JNIEnv *env, jclass cls, jint fd, jint rows, jint cols) {
  (void)env; (void)cls;
  struct winsize ws = {.ws_row = (unsigned short)rows, .ws_col = (unsigned short)cols};
  ioctl(fd, TIOCSWINSZ, &ws);
}

/* Blocks until the child exits: exit code, or 128 + signal number. */
JNIEXPORT jint JNICALL Java_com_mobilecode_pty_Pty_waitFor(JNIEnv *env, jclass cls, jint pid) {
  (void)env; (void)cls;
  int status = 0;
  while (waitpid(pid, &status, 0) < 0) {
    if (errno != EINTR) return -1;
  }
  if (WIFEXITED(status)) return WEXITSTATUS(status);
  if (WIFSIGNALED(status)) return 128 + WTERMSIG(status);
  return -1;
}

/* SIGHUP to the whole session (the child is a process-group leader), like closing a terminal window. */
JNIEXPORT void JNICALL Java_com_mobilecode_pty_Pty_hangup(JNIEnv *env, jclass cls, jint pid) {
  (void)env; (void)cls;
  if (pid > 0) {
    kill(-pid, SIGHUP);
    kill(pid, SIGHUP);
  }
}
