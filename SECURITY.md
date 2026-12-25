# Security

prisma-safe-migrate exists to prevent data loss. A case where it lets a destructive migration through without reporting it, touches a non-local database without `--allow-host`, or runs a Prisma command outside its closed list is treated as a security issue.

Please report it privately through GitHub's "Report a vulnerability" button (Security tab of the repository) rather than in a public issue. You will get an answer within a few days.
