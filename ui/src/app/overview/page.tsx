"use client";

import Link from 'next/link';

import { PageLayout } from '@/components/layout/PageLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/lib/auth';

export default function OverviewPage() {
    const { user, provider } = useAuth();
    const isOSSMode = provider !== 'stack';

    return (
        <PageLayout
            title={isOSSMode ? "Welcome to Fcoused" : `Welcome${user?.displayName ? `, ${user.displayName.split(' ')[0]}` : ''}!`}
            description={isOSSMode ? "Build and manage Fcoused voice AI workflows." : "Get started with building voice AI workflows"}>
            {/* Quick Actions */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <Card>
                    <CardHeader>
                        <CardTitle>Create and Manage your Voice Agents</CardTitle>
                        <CardDescription>
                            Build powerful AI Voice Agents with our visual editor
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <Button asChild>
                            <Link href="/workflow">
                                Go to Agents
                            </Link>
                        </Button>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle>Run a Call Campaign</CardTitle>
                        <CardDescription>
                            Upload a contact sheet and schedule outbound calls for your voice agents
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <Button asChild variant="outline">
                            <Link href="/campaigns">
                                Go to Campaigns
                            </Link>
                        </Button>
                    </CardContent>
                </Card>
            </div>

        </PageLayout>
    );
}
