<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

use RuntimeException;

final class MembershipConflict extends RuntimeException {}
