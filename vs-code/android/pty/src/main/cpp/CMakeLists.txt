cmake_minimum_required(VERSION 3.22.1)
project(mcpty C)
add_library(mcpty SHARED pty.c)
target_compile_options(mcpty PRIVATE -Wall -Wextra -Werror -O2)
