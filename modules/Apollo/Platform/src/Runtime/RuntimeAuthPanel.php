<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use Filament\Panel;

final class RuntimeAuthPanel extends Panel
{
    public function __construct()
    {
        // Panel::id() calls global configuration callbacks that install UI
        // plugins. This auth-only context must never enter that UI lifecycle.
        $this->id = 'apollo-runtime';
        $this->authGuard = 'web';
    }
}
