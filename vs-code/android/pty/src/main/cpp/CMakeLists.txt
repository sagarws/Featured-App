cmake_minimum_required(VERSION 3.22.1)
project(mcpty C)
add_library(mcpty SHARED pty.c)
target_compile_options(mcpty PRIVATE -Wall -Wextra -Werror -O2)
# 16 KB page devices (Android 15+, required by Google Play): align LOAD segments to 16 KB.
target_link_options(mcpty PRIVATE "-Wl,-z,max-page-size=16384")
