package com.mobilecode.pty;

import java.io.IOException;

/** JNI pseudo-terminal (see src/main/cpp/pty.c). */
public final class Pty {
  static {
    System.loadLibrary("mcpty");
  }

  private Pty() {}

  /** Starts {@code path} on a new PTY. Returns {pid, masterFd}. */
  public static native int[] open(String path, String[] argv, String[] envp, String cwd, int rows, int cols)
      throws IOException;

  public static native void resize(int fd, int rows, int cols);

  /** Blocks until the process exits: its exit code, or 128 + signal. */
  public static native int waitFor(int pid);

  /** Sends SIGHUP to the process group. */
  public static native void hangup(int pid);
}
