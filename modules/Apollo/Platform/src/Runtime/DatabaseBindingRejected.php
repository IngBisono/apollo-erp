<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use RuntimeException;

/** The database was reachable but is not this installation's bound database. */
final class DatabaseBindingRejected extends RuntimeException {}
