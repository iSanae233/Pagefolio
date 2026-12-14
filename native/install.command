#!/bin/sh
cd "$(dirname "$0")" || exit 1
/usr/bin/python3 -I register.py
status=$?
[ "$status" -eq 0 ] || printf '\nCheck Python 3.9+ and the Codex path.\n'
printf '\nPress Enter to close. '
read -r answer
exit "$status"
